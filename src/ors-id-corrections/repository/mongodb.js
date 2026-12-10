import { MongoServerError } from 'mongodb'

import { FROM_PRIMARY } from '#common/helpers/from-primary.js'

/** @import { Db, WithId } from 'mongodb' */
/** @import { CorrectionKey, OrsIdChange, OrsIdCorrection, OrsIdCorrectionsRepositoryFactory, SiteOutcome } from './port.js' */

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
  newOrsId
}) => ({
  copy: {
    year,
    ...(applicationReference === undefined ? {} : { applicationReference }),
    siteId
  },
  newOrsId
})

/**
 * @param {SiteOutcome} site
 * @returns {SiteOutcome}
 */
const toSiteOutcome = ({ siteId, previousOrsId, orsId, outcome }) => ({
  siteId,
  previousOrsId,
  orsId,
  outcome
})

/**
 * @param {WithId<OrsIdCorrection>} document
 * @returns {OrsIdCorrection}
 */
const toCorrection = ({
  organisationNumber,
  registrationNumber,
  changes,
  sites,
  correctedBy,
  correctedAt
}) => ({
  organisationNumber,
  registrationNumber,
  changes: changes.map(toChange),
  sites: sites.map(toSiteOutcome),
  correctedBy,
  correctedAt
})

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
