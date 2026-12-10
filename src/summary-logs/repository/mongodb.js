import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'
import {
  calculateExpiresAt,
  SUMMARY_LOG_FAILURE_STATUS,
  SUMMARY_LOG_STATUS
} from '#domain/summary-logs/status.js'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import Boom from '@hapi/boom'
import { dropIndexIfPresent } from '#common/helpers/drop-index-if-present.js'
import { writeAtVersion } from '#common/helpers/write-at-version.js'
import { readAtMinimumVersion } from '#common/helpers/polling/read-at-minimum-version.js'
import { buildDownloadDisposition } from './download-disposition.js'
import { parseSummaryLogUri } from './parse-uri.js'
import { normaliseStoredSummaryLog } from './normalise-load-row-ids.js'
import { readStoredSummaryLog } from './stored-accreditation.js'
import { keyedBy, submittedKeyedBy } from './natural-keys.js'
import {
  validateId,
  validateSummaryLogInsert,
  validateSummaryLogKey,
  validateSummaryLogUpdate
} from './validation.js'

export const COLLECTION_NAME = 'summary-logs'
const MONGODB_DUPLICATE_KEY_ERROR_CODE = 11000
const SUBMITTING_LOCK_INDEX_NAME = 'summary_log_submitting_lock_by_number'

const RETIRED_SUBMITTING_LOCK_INDEX_NAMES = [
  'organisationId_1_registrationId_1',
  'summary_log_submitting_lock'
]
const RETIRED_YEAR_SCOPED_ID_INDEX_NAME =
  'organisationId_1_registrationId_1_year_1_accreditationId_1_status_1_submittedAt_-1'
const RETIRED_ID_INDEX_NAME =
  'organisationId_1_registrationId_1_status_1_submittedAt_-1'

/**
 * Creates the submitting lock, then drops the locks it replaces. Creating
 * first leaves no window without a lock.
 *
 * @param {import('mongodb').Collection} collection
 */
async function ensureSubmittingLockIndex(collection) {
  // At most one submitting summary log per registration, year and
  // accreditation.
  await collection.createIndex(
    {
      organisationNumber: 1,
      registrationNumber: 1,
      year: 1,
      accreditationNumber: 1
    },
    {
      name: SUBMITTING_LOCK_INDEX_NAME,
      unique: true,
      partialFilterExpression: { status: 'submitting' }
    }
  )

  await Promise.all(
    RETIRED_SUBMITTING_LOCK_INDEX_NAMES.map((name) =>
      dropIndexIfPresent(collection, name)
    )
  )
}

/**
 * Ensures the collection exists with required indexes.
 * Safe to call multiple times - MongoDB createIndex is idempotent.
 *
 * @param {import('mongodb').Db} db
 * @returns {Promise<import('mongodb').Collection>}
 */
async function ensureCollection(db) {
  const collection = db.collection(COLLECTION_NAME)

  await ensureSubmittingLockIndex(collection)

  // TTL index for automatic cleanup of non-submitted summary logs
  await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })

  // The waste balance ledger records a submission by its file, so a download
  // reached from the ledger is looked up that way.
  await collection.createIndex({ 'file.id': 1 })

  // Serves findLatestSubmitted and findAll. A registration holds few enough
  // summary logs that the year and accreditation are filtered after it.
  await collection.createIndex({
    organisationNumber: 1,
    registrationNumber: 1,
    status: 1,
    submittedAt: -1
  })

  await dropIndexIfPresent(collection, RETIRED_YEAR_SCOPED_ID_INDEX_NAME)
  await dropIndexIfPresent(collection, RETIRED_ID_INDEX_NAME)

  return collection
}

const insert = (db) => async (id, summaryLog) => {
  const validatedId = validateId(id)
  const validatedSummaryLog = validateSummaryLogInsert(summaryLog)

  const version = 1
  try {
    await db
      .collection(COLLECTION_NAME)
      .insertOne({ _id: validatedId, version, ...validatedSummaryLog })
  } catch (error) {
    if (error.code === MONGODB_DUPLICATE_KEY_ERROR_CODE) {
      throw Boom.conflict(`Summary log with id ${validatedId} already exists`)
    }
    throw error
  }
  return version
}

// Older summary logs hold these; an update drops them.
const DATABASE_IDS = { organisationId: '', registrationId: '' }

/**
 * Logs a stale update to a summary log, and gives the 409 to throw.
 *
 * @param {TypedLogger} logger
 * @param {SummaryLogId} id
 * @param {number} version
 * @returns {(currentVersion: number) => Error}
 */
const versionConflict = (logger, id, version) => (currentVersion) => {
  const conflictError = new Error(
    `Version conflict: attempted to update with version ${version} but current version is ${currentVersion}`
  )
  logger.error({
    err: conflictError,
    message: `Version conflict detected for summary log ${id}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.DB,
      action: LOGGING_EVENT_ACTIONS.VERSION_CONFLICT_DETECTED,
      reference: id
    }
  })
  return Boom.conflict(conflictError.message)
}

const update = (db, logger) => async (id, version, updates) => {
  const validatedId = validateId(id)
  const validatedUpdates = validateSummaryLogUpdate(updates)

  const written = await writeAtVersion(db.collection(COLLECTION_NAME), {
    filter: { _id: validatedId },
    version,
    update: { $set: validatedUpdates, $unset: DATABASE_IDS },
    conflict: versionConflict(logger, validatedId, version)
  })

  if (!written) {
    throw Boom.notFound(`Summary log with id ${validatedId} not found`)
  }

  const { _id, version: writtenVersion, ...summaryLog } = written
  return {
    version: writtenVersion,
    summaryLog: fromStored(
      validatedId,
      /** @type {StoredSummaryLog} */ (summaryLog)
    )
  }
}

/**
 * @import { Collection, Db, Filter } from 'mongodb'
 * @import { SummaryLogKey } from '#domain/summary-logs/numbers.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { SummaryLogVersion, SummaryLogWithId } from './port.js'
 * @import { SummaryLogFileId, SummaryLogId } from '#domain/summary-logs/ids.js'
 *
 * @import { StoredSummaryLog } from './port.js'
 * @import { TypedLogger } from '#common/hapi-types.js'
 * @import { ConsistencyBudget } from '#common/helpers/polling/read-at-minimum-version.js'
 *
 * @typedef {StoredSummaryLog & { _id: SummaryLogId, version: number }} SummaryLogDocument
 */

/**
 * Production holds two summary logs that record no accreditation, which no
 * backfill could give one and which nobody can delete. Every read that returns
 * a summary log leaves them out, so the domain never sees them.
 */
const RECORDS_ITS_ACCREDITATION = { accreditationNumber: { $exists: true } }

/**
 * @param {Filter<SummaryLogDocument>} filter
 * @returns {Filter<SummaryLogDocument>}
 */
const recorded = (filter) => ({ $and: [filter, RECORDS_ITS_ACCREDITATION] })

/**
 * @param {SummaryLogId} id
 * @param {StoredSummaryLog} summaryLog
 */
const fromStored = (id, summaryLog) =>
  readStoredSummaryLog(id, normaliseStoredSummaryLog(summaryLog))

/**
 * @param {Db} db
 * @returns {Collection<SummaryLogDocument>}
 */
const summaryLogs = (db) =>
  /** @type {Collection<SummaryLogDocument>} */ (db.collection(COLLECTION_NAME))

/**
 * @overload
 * @param {Db} db
 * @param {Filter<SummaryLogDocument>} filter
 * @param {number} minimumVersion
 * @param {ConsistencyBudget} [consistencyBudget]
 * @returns {Promise<SummaryLogVersion>}
 */
/**
 * @overload
 * @param {Db} db
 * @param {Filter<SummaryLogDocument>} filter
 * @param {number} [minimumVersion]
 * @param {ConsistencyBudget} [consistencyBudget]
 * @returns {Promise<SummaryLogVersion | null>}
 */
/**
 * @param {Db} db
 * @param {Filter<SummaryLogDocument>} filter
 * @param {number} [minimumVersion]
 * @param {ConsistencyBudget} [consistencyBudget]
 * @returns {Promise<SummaryLogVersion | null>}
 */
async function findOneVersion(db, filter, minimumVersion, consistencyBudget) {
  const doc = await readAtMinimumVersion(
    () => summaryLogs(db).findOne(recorded(filter)),
    minimumVersion,
    consistencyBudget
  )
  if (!doc) {
    return null
  }
  const { _id, version, ...summaryLog } = doc
  return { version, summaryLog: fromStored(_id, summaryLog) }
}

/**
 * @param {Db} db
 * @param {ConsistencyBudget} consistencyBudget
 */
const findById = (db, consistencyBudget) => {
  /**
   * @overload
   * @param {SummaryLogId} id
   * @returns {Promise<SummaryLogVersion | null>}
   */
  /**
   * @overload
   * @param {SummaryLogId} id
   * @param {number} minimumVersion
   * @returns {Promise<SummaryLogVersion>}
   */
  /**
   * @param {SummaryLogId} id
   * @param {number} [minimumVersion]
   */
  async function findSummaryLogById(id, minimumVersion) {
    return findOneVersion(
      db,
      { _id: validateId(id) },
      minimumVersion,
      consistencyBudget
    )
  }
  return findSummaryLogById
}

/** @param {Db} db */
const findByFileId = (db) => async (/** @type {SummaryLogFileId} */ fileId) =>
  findOneVersion(db, { 'file.id': validateId(fileId) })

/**
 * @param {Db} db
 * @param {Filter<SummaryLogDocument>} filter
 * @returns {Promise<SummaryLogWithId | null>}
 */
const latestSubmitted = async (db, filter) => {
  const doc = await summaryLogs(db).findOne(
    recorded({ ...filter, status: SUMMARY_LOG_STATUS.SUBMITTED }),
    { sort: { submittedAt: -1 } }
  )

  if (!doc) {
    return null
  }

  const { _id, version, ...summaryLog } = doc
  return { id: _id, version, summaryLog: fromStored(_id, summaryLog) }
}

/**
 * Submitted and failed summary logs, newest upload first.
 *
 * @param {Db} db
 * @param {Filter<SummaryLogDocument>} filter
 * @returns {Promise<SummaryLogWithId[]>}
 */
const uploads = async (db, filter) => {
  const docs = await summaryLogs(db)
    .aggregate([
      {
        $match: recorded({
          ...filter,
          status: {
            $in: [SUMMARY_LOG_STATUS.SUBMITTED, ...SUMMARY_LOG_FAILURE_STATUS]
          }
        })
      },
      {
        $addFields: {
          _uploadedAt: { $ifNull: ['$submittedAt', '$createdAt'] }
        }
      },
      { $sort: { _uploadedAt: -1 } }
    ])
    .toArray()

  return /** @type {(SummaryLogDocument & { _uploadedAt: string })[]} */ (
    docs
  ).map((doc) => {
    const { _id, version, _uploadedAt: _u, ...summaryLog } = doc
    return { id: _id, version, summaryLog: fromStored(_id, summaryLog) }
  })
}

/**
 * @param {SummaryLogKey} key
 * @returns {Filter<SummaryLogDocument>}
 */
const keyFilter = (key) => {
  const { organisationNumber, registrationNumber, accreditationNumber, year } =
    validateSummaryLogKey(key)
  return {
    organisationNumber,
    registrationNumber,
    ...(accreditationNumber !== undefined && { accreditationNumber }),
    ...(year !== undefined && { year })
  }
}

/** @param {Db} db */
const findLatestSubmitted =
  (db) =>
  /** @param {SummaryLogKey} key */
  async (key) => {
    const found = await latestSubmitted(db, keyFilter(key))
    return found && submittedKeyedBy(key)(found)
  }

/** @param {Db} db */
const findAll =
  (db) =>
  /** @param {SummaryLogKey} key */
  async (key) =>
    (await uploads(db, keyFilter(key))).map(keyedBy(key))

const findAllSummaryLogStatsByRegistration =
  (db) =>
  /** @param {Year} year */
  async (year) => {
    const docs = await db
      .collection(COLLECTION_NAME)
      .aggregate([
        {
          $match: {
            year,
            status: {
              $in: [SUMMARY_LOG_STATUS.SUBMITTED, ...SUMMARY_LOG_FAILURE_STATUS]
            }
          }
        },
        {
          $group: {
            _id: {
              organisationNumber: '$organisationNumber',
              registrationNumber: '$registrationNumber'
            },
            lastSuccessful: {
              $max: {
                $cond: [
                  { $not: [{ $in: ['$status', SUMMARY_LOG_FAILURE_STATUS] }] },
                  '$submittedAt',
                  null
                ]
              }
            },
            lastFailed: {
              $max: {
                $cond: [
                  { $in: ['$status', SUMMARY_LOG_FAILURE_STATUS] },
                  '$createdAt',
                  null
                ]
              }
            },
            successfulCount: {
              $sum: {
                $cond: [{ $in: ['$status', SUMMARY_LOG_FAILURE_STATUS] }, 0, 1]
              }
            },
            failedCount: {
              $sum: {
                $cond: [{ $in: ['$status', SUMMARY_LOG_FAILURE_STATUS] }, 1, 0]
              }
            }
          }
        }
      ])
      .toArray()

    return docs.map((doc) => ({
      organisationNumber: doc._id.organisationNumber,
      registrationNumber: doc._id.registrationNumber,
      lastSuccessful: doc.lastSuccessful ? new Date(doc.lastSuccessful) : null,
      lastFailed: doc.lastFailed ? new Date(doc.lastFailed) : null,
      successfulCount: doc.successfulCount,
      failedCount: doc.failedCount
    }))
  }

const transitionToSubmittingExclusive = (db) => async (logId) => {
  const validatedId = validateId(logId)
  const submittedAt = new Date().toISOString()
  const expiresAt = calculateExpiresAt(SUMMARY_LOG_STATUS.SUBMITTING)

  // One conditional write answers every case without a read that could lag
  // behind it: the document as it stood before says whether it existed and
  // whether it was validated, and only a validated document is changed.
  const submitted = {
    status: SUMMARY_LOG_STATUS.SUBMITTING,
    submittedAt,
    expiresAt
  }
  const submitting = { ...submitted, version: { $add: ['$version', 1] } }
  const whenValidated = {
    $cond: [
      { $eq: ['$status', SUMMARY_LOG_STATUS.VALIDATED] },
      { $mergeObjects: ['$$ROOT', submitting] },
      '$$ROOT'
    ]
  }

  /** @type {any} */
  const findFilter = recorded({ _id: validatedId })
  let before
  try {
    before = await db
      .collection(COLLECTION_NAME)
      .findOneAndUpdate(findFilter, [{ $replaceWith: whenValidated }], {
        returnDocument: 'before'
      })
  } catch (error) {
    // The submitting lock refuses a second submitting summary log
    if (error.code === MONGODB_DUPLICATE_KEY_ERROR_CODE) {
      return { success: false }
    }
    throw error
  }

  if (!before) {
    throw Boom.notFound(`Summary log with id ${validatedId} not found`)
  }

  if (before.status !== SUMMARY_LOG_STATUS.VALIDATED) {
    throw Boom.conflict(
      `Summary log must be validated before submission. Current status: ${before.status}`
    )
  }

  const { _id, version, ...summaryLog } = before

  return {
    success: true,
    summaryLog: fromStored(_id, { ...summaryLog, ...submitted }),
    version: version + 1
  }
}

/** @typedef {import('@aws-sdk/client-s3').S3Client} S3Client */

const XLSX_EXTENSION = 'xlsx'

const signDownload =
  (db, s3Client, preSignedUrlExpiry) =>
  async (filter, reference, registrationNumber) => {
    const doc = await db.collection(COLLECTION_NAME).findOne(recorded(filter))

    if (!doc?.file?.uri) {
      throw Boom.notFound('Summary log file not found')
    }

    const { Bucket, Key } = parseSummaryLogUri(doc.file.uri, reference)
    const command = new GetObjectCommand({
      Bucket,
      Key,
      ...(registrationNumber && {
        ResponseContentDisposition: buildDownloadDisposition(
          registrationNumber,
          doc.submittedAt ?? doc.createdAt,
          XLSX_EXTENSION
        )
      })
    })
    const url = await getSignedUrl(s3Client, command, {
      expiresIn: preSignedUrlExpiry
    })
    const expiresAt = new Date(
      Date.now() + preSignedUrlExpiry * 1000
    ).toISOString()

    const { accreditationNumber } = readStoredSummaryLog(doc._id, doc)
    return { url, expiresAt, accreditationNumber }
  }

const getDownloadUrl =
  (db, s3Client, preSignedUrlExpiry) =>
  async (summaryLogId, registrationNumber) => {
    const validatedId = validateId(summaryLogId)

    return signDownload(db, s3Client, preSignedUrlExpiry)(
      /** @type {any} */ ({ _id: validatedId }),
      validatedId,
      registrationNumber
    )
  }

const getDownloadUrlByFileId =
  (db, s3Client, preSignedUrlExpiry) => async (fileId, registrationNumber) => {
    const validatedId = validateId(fileId)

    return signDownload(db, s3Client, preSignedUrlExpiry)(
      /** @type {any} */ ({ 'file.id': validatedId }),
      validatedId,
      registrationNumber
    )
  }

/**
 * @typedef {Object} SummaryLogsS3Config
 * @property {S3Client} s3Client - AWS S3 client for generating download URLs
 * @property {number} preSignedUrlExpiry - Expiry time in seconds for download URLs
 */

/**
 * @param {import('mongodb').Db} db - MongoDB database instance
 * @param {SummaryLogsS3Config} s3Config - S3 configuration for download URLs
 * @param {ConsistencyBudget} [consistencyBudget] - how long a read waits for
 *   a version to reach the secondary
 * @returns {Promise<import('./port.js').SummaryLogsRepositoryFactory>}
 */
export const createSummaryLogsRepository = async (
  db,
  s3Config,
  consistencyBudget = {}
) => {
  await ensureCollection(db)

  return (logger) => ({
    insert: insert(db),
    update: update(db, logger),
    findById: findById(db, consistencyBudget),
    findByFileId: findByFileId(db),
    findLatestSubmitted: findLatestSubmitted(db),
    findAll: findAll(db),
    findAllSummaryLogStatsByRegistration:
      findAllSummaryLogStatsByRegistration(db),
    transitionToSubmittingExclusive: transitionToSubmittingExclusive(db),
    getDownloadUrl: getDownloadUrl(
      db,
      s3Config.s3Client,
      s3Config.preSignedUrlExpiry
    ),
    getDownloadUrlByFileId: getDownloadUrlByFileId(
      db,
      s3Config.s3Client,
      s3Config.preSignedUrlExpiry
    )
  })
}
