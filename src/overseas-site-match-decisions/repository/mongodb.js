import { MongoServerError } from 'mongodb'

/** @import { Db, WithId } from 'mongodb' */
/** @import { CounterpartCopy, DecisionKey, OverseasSiteMatchDecision, OverseasSiteMatchDecisionsRepositoryFactory } from './port.js' */

export const OVERSEAS_SITE_MATCH_DECISIONS_COLLECTION_NAME =
  'overseas-site-match-decisions'

/** A read straight after a decision is recorded must see it. */
const FROM_PRIMARY = /** @type {const} */ ({ readPreference: 'primary' })

/** @param {DecisionKey} key */
const keyFilter = ({ organisationNumber, registrationNumber, orsId }) => ({
  organisationNumber,
  registrationNumber,
  orsId
})

const DUPLICATE_KEY = 11000

/**
 * No two decisions choose one copy. A decision that chooses none, or has not
 * decided yet, is left out.
 */
const CHOSEN_COPY_INDEX = {
  keys: {
    'counterpart.year': 1,
    'counterpart.applicationReference': 1,
    'counterpart.siteId': 1
  },
  options: {
    name: 'chosenCopy',
    unique: true,
    partialFilterExpression: { 'counterpart.0': { $exists: true } }
  }
}

/**
 * @param {unknown} error
 * @returns {error is MongoServerError}
 */
const isDuplicate = (error) =>
  error instanceof MongoServerError && error.code === DUPLICATE_KEY

/**
 * Whether the error is a duplicate on the chosen copy index rather than on the
 * site's key.
 *
 * @param {unknown} error
 */
const isChosenCopyDuplicate = (error) =>
  isDuplicate(error) &&
  error.message.includes(`index: ${CHOSEN_COPY_INDEX.options.name} `)

/**
 * A decision as stored. A stored decision may have no reason, and may hold
 * fields a decision does not, which the conversion leaves out.
 *
 * @typedef {Omit<OverseasSiteMatchDecision, 'reason'> & { reason?: string }} StoredDecision
 */

/** @param {CounterpartCopy} copy */
const toCopy = ({ year, applicationReference, siteId }) => ({
  year,
  applicationReference,
  siteId
})

/**
 * @param {WithId<StoredDecision>} document
 * @returns {OverseasSiteMatchDecision}
 */
const toDecision = ({
  organisationNumber,
  registrationNumber,
  orsId,
  counterpart,
  reason = '',
  decidedBy,
  decidedAt
}) => ({
  organisationNumber,
  registrationNumber,
  orsId,
  counterpart: counterpart === null ? null : counterpart.map(toCopy),
  reason,
  decidedBy,
  decidedAt
})

/**
 * Creates the collection's unique key index, then returns the repository
 * factory.
 *
 * @param {Db} db
 * @returns {Promise<OverseasSiteMatchDecisionsRepositoryFactory>}
 */
export const createMongoOverseasSiteMatchDecisionsRepository = async (db) => {
  /** @type {import('mongodb').Collection<StoredDecision>} */
  const collection = db.collection(
    OVERSEAS_SITE_MATCH_DECISIONS_COLLECTION_NAME
  )
  await collection.createIndex(
    { organisationNumber: 1, registrationNumber: 1, orsId: 1 },
    { unique: true },
    undefined
  )
  await collection.createIndex(
    CHOSEN_COPY_INDEX.keys,
    CHOSEN_COPY_INDEX.options,
    undefined
  )

  return () => ({
    create: async (decision) => {
      try {
        await collection.insertOne({ ...decision })
        return { outcome: 'created' }
      } catch (error) {
        if (isChosenCopyDuplicate(error)) {
          return { outcome: 'counterpart-already-chosen' }
        }
        if (isDuplicate(error)) {
          return { outcome: 'decision-exists' }
        }
        throw error
      }
    },

    change: async (key, change) => {
      try {
        const document = await collection.findOneAndUpdate(
          keyFilter(key),
          { $set: change },
          { returnDocument: 'after' }
        )
        return document
          ? { outcome: 'changed', decision: toDecision(document) }
          : { outcome: 'no-decision' }
      } catch (error) {
        if (isChosenCopyDuplicate(error)) {
          return { outcome: 'counterpart-already-chosen' }
        }
        throw error
      }
    },

    find: async (key) => {
      const document = await collection.findOne(keyFilter(key), FROM_PRIMARY)
      return document ? toDecision(document) : null
    },

    remove: async (key) => {
      const result = await collection.deleteOne(keyFilter(key))
      return { removed: result.deletedCount > 0 }
    },

    list: async () => {
      const documents = await collection
        .find({}, FROM_PRIMARY)
        .sort({ registrationNumber: 1, orsId: 1 })
        .toArray()
      return documents.map(toDecision)
    }
  })
}
