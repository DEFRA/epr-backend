import { MongoServerError } from 'mongodb'

/** @import { Db, WithId } from 'mongodb' */
/** @import { FlagKey, OverseasSiteInvestigationFlag, OverseasSiteInvestigationFlagsRepositoryFactory } from './port.js' */

export const OVERSEAS_SITE_INVESTIGATION_FLAGS_COLLECTION_NAME =
  'overseas-site-investigation-flags'

/** A read straight after a flag is recorded must see it. */
const FROM_PRIMARY = /** @type {const} */ ({ readPreference: 'primary' })

/** @param {FlagKey} key */
const keyFilter = ({ organisationNumber, registrationNumber, orsId }) => ({
  organisationNumber,
  registrationNumber,
  orsId
})

const DUPLICATE_KEY = 11000

/** @param {unknown} error */
const isDuplicate = (error) =>
  error instanceof MongoServerError && error.code === DUPLICATE_KEY

/**
 * Leaves out any stored field a flag does not hold.
 *
 * @param {WithId<OverseasSiteInvestigationFlag>} document
 * @returns {OverseasSiteInvestigationFlag}
 */
const toFlag = ({
  organisationNumber,
  registrationNumber,
  orsId,
  note,
  flaggedBy,
  flaggedAt
}) => ({
  organisationNumber,
  registrationNumber,
  orsId,
  note,
  flaggedBy,
  flaggedAt
})

/**
 * Creates the collection's unique key index, then returns the repository
 * factory.
 *
 * @param {Db} db
 * @returns {Promise<OverseasSiteInvestigationFlagsRepositoryFactory>}
 */
export const createMongoOverseasSiteInvestigationFlagsRepository = async (
  db
) => {
  /** @type {import('mongodb').Collection<OverseasSiteInvestigationFlag>} */
  const collection = db.collection(
    OVERSEAS_SITE_INVESTIGATION_FLAGS_COLLECTION_NAME
  )
  await collection.createIndex(
    { organisationNumber: 1, registrationNumber: 1, orsId: 1 },
    { unique: true },
    undefined
  )

  return () => ({
    create: async (flag) => {
      try {
        await collection.insertOne({ ...flag })
        return { outcome: 'created' }
      } catch (error) {
        if (isDuplicate(error)) {
          return { outcome: 'flag-exists' }
        }
        throw error
      }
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
      return documents.map(toFlag)
    }
  })
}
