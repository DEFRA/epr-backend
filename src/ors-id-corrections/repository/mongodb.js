import { MongoServerError } from 'mongodb'

import { FROM_PRIMARY } from '#common/helpers/from-primary.js'

/** @import { Db, WithId } from 'mongodb' */
/** @import { CorrectionKey, CorrectionRequest, CorrectionResult, CorrectionSent, OrsIdChange, OrsIdCorrection, OrsIdCorrectionsRepositoryFactory, RegistrationServiceProblem } from './port.js' */

export const ORS_ID_CORRECTIONS_COLLECTION_NAME = 'ors-id-corrections'

const DUPLICATE_KEY = 11000

/** @param {CorrectionKey} key */
const keyFilter = ({ organisationNumber, registrationNumber }) => ({
  organisationNumber,
  registrationNumber
})

/**
 * @param {unknown} error
 * @returns {error is MongoServerError}
 */
const isDuplicate = (error) =>
  error instanceof MongoServerError && error.code === DUPLICATE_KEY

/**
 * A stored copy may hold fields a copy does not, which the conversion leaves
 * out.
 *
 * @param {OrsIdChange} change
 * @returns {OrsIdChange}
 */
const toChange = ({
  copy: { year, applicationReference, siteId },
  currentOrsId,
  newOrsId
}) => ({
  copy: {
    year,
    ...(applicationReference === undefined ? {} : { applicationReference }),
    siteId
  },
  currentOrsId,
  newOrsId
})

/**
 * @param {CorrectionRequest} request
 * @returns {CorrectionRequest}
 */
const toRequest = ({ requestId, pairs, reason }) => ({
  requestId,
  pairs: pairs.map(({ from, to }) => ({ from, to })),
  reason
})

/**
 * @param {RegistrationServiceProblem} problem
 * @returns {RegistrationServiceProblem}
 */
const toProblem = ({ code, detail, orsIds }) => ({
  code,
  ...(detail === undefined ? {} : { detail }),
  ...(orsIds === undefined ? {} : { orsIds })
})

/**
 * @param {CorrectionResult} result
 * @returns {CorrectionResult}
 */
const toResult = ({ pairs, released, warnings, applications }) => ({
  pairs: pairs.map(({ from, to, outcome, years }) => ({
    from,
    to,
    outcome,
    years
  })),
  released,
  warnings: warnings.map(toProblem),
  applications: applications.map(
    ({ year, applicationReference, accreditationNumber }) => ({
      year,
      ...(applicationReference === undefined ? {} : { applicationReference }),
      ...(accreditationNumber === undefined ? {} : { accreditationNumber })
    })
  )
})

/**
 * @param {WithId<OrsIdCorrection>} document
 * @returns {CorrectionSent}
 */
const toCorrectionSent = ({
  organisationNumber,
  registrationNumber,
  changes,
  request,
  correctedBy,
  correctedAt
}) => ({
  organisationNumber,
  registrationNumber,
  changes: changes.map(toChange),
  request: toRequest(request),
  correctedBy,
  correctedAt
})

/**
 * @param {WithId<OrsIdCorrection>} document
 * @returns {OrsIdCorrection}
 */
const toCorrection = (document) => {
  const sent = toCorrectionSent(document)
  return document.status === 'pending'
    ? { status: 'pending', ...sent }
    : { status: 'corrected', ...sent, result: toResult(document.result) }
}

/**
 * Creates the collection's unique key index, then returns the repository
 * factory.
 *
 * @param {Db} db
 * @returns {Promise<OrsIdCorrectionsRepositoryFactory>}
 */
export const createMongoOrsIdCorrectionsRepository = async (db) => {
  /** @type {import('mongodb').Collection<OrsIdCorrection>} */
  const collection = db.collection(ORS_ID_CORRECTIONS_COLLECTION_NAME)
  await collection.createIndex(
    { organisationNumber: 1, registrationNumber: 1 },
    { unique: true },
    undefined
  )

  return () => ({
    create: async (correction) => {
      try {
        await collection.insertOne({ ...correction })
        return { outcome: 'created' }
      } catch (error) {
        if (isDuplicate(error)) {
          return { outcome: 'correction-exists' }
        }
        throw error
      }
    },

    complete: async (correction) => {
      await collection.replaceOne(
        { ...keyFilter(correction), status: 'pending' },
        { ...correction }
      )
    },

    remove: async (key) => {
      await collection.deleteOne({ ...keyFilter(key), status: 'pending' })
    },

    find: async (key) => {
      const document = await collection.findOne(keyFilter(key), FROM_PRIMARY)
      return document ? toCorrection(document) : null
    },

    list: async () => {
      const documents = await collection
        .find({}, FROM_PRIMARY)
        .sort({ registrationNumber: 1 })
        .toArray()
      return documents.map(toCorrection)
    }
  })
}
