import Boom from '@hapi/boom'
import { ObjectId } from 'mongodb'

import { dropIndexIfPresent } from '#common/helpers/drop-index-if-present.js'
import { FROM_PRIMARY } from '#common/helpers/from-primary.js'
import { writeAtVersion } from '#common/helpers/write-at-version.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'
import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import { PrnNumberConflictError, PRN_VERSION_CONFLICT } from './port.js'
import { validatePrnInsert, validatePrnRead } from './validation.js'
import { throwWatermarkRegression } from './watermark-guard.js'

/** @import { Collection, Db, Document, Filter, WithId } from 'mongodb' */
/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { PackagingRecyclingNote } from '#packaging-recycling-notes/domain/model.js' */
/** @import { AccreditationTonnage, FindByIdsParams, FindByStatusParams, PackagingRecyclingNotesRepositoryFactory, SumTonnageByAccreditationParams, PaginatedResult, PersistProjectionParams, UpdateStatusParams, UpdateWatermarkParams } from './port.js' */
/** @import { TypedLogger } from '#common/hapi-types.js' */
/** @import { VersionedChange } from '#common/helpers/write-at-version.js' */

export const COLLECTION_NAME = 'packaging-recycling-notes'
const MONGODB_DUPLICATE_KEY_ERROR_CODE = 11000
const RETIRED_ORGANISATION_STATUS_INDEX_NAME = 'organisationId_status'

/**
 * Ensures the prnNumber index exists with the unique constraint.
 * If an older non-unique index exists, drops it and recreates with unique: true.
 *
 * @param {Collection} collection
 */
async function ensurePrnNumberIndex(collection) {
  const indexName = 'prnNumber'

  try {
    const indexes = await collection.indexes()
    const existingIndex = indexes.find((idx) => idx.name === indexName)

    if (existingIndex && !existingIndex.unique) {
      await collection.dropIndex(indexName)
    }
  } catch (error) {
    // NamespaceNotFound means the collection doesn't exist yet.
    // This is fine - createIndex below will create the collection.
    if (error.codeName !== 'NamespaceNotFound') {
      throw error
    }
  }

  await collection.createIndex(
    { prnNumber: 1 },
    { name: indexName, sparse: true, unique: true }
  )
}

/**
 * Ensures the status_currentStatusAt compound index exists.
 * Covers findByStatus queries: status + date range + cursor pagination.
 *
 * @param {Collection} collection
 */
async function ensureStatusDateIndex(collection) {
  try {
    await collection.createIndex(
      { 'status.currentStatus': 1, 'status.currentStatusAt': 1, _id: 1 },
      { name: 'status_currentStatusAt' }
    )
  } catch (error) {
    if (error.codeName !== 'NamespaceNotFound') {
      throw error
    }
  }
}

/**
 * @param {Db} db
 * @returns {Promise<Collection>}
 */
async function ensureCollection(db) {
  const collection = db.collection(COLLECTION_NAME)

  await dropIndexIfPresent(collection, RETIRED_ORGANISATION_STATUS_INDEX_NAME)

  // Unique index for PRN numbers - sparse to allow null values
  // Uses helper to handle migration from older non-unique index
  await ensurePrnNumberIndex(collection)

  await ensureStatusDateIndex(collection)

  await collection.createIndex(
    {
      'organisation.organisationNumber': 1,
      'registration.registrationNumber': 1,
      'accreditation.accreditationNumber': 1
    },
    { name: 'accreditationNumbers' }
  )

  return collection
}

/**
 * @param {Db} db
 * @param {string} id
 * @param {import('./port.js').PrnReadOptions} [options]
 * @returns {Promise<PackagingRecyclingNote | null>}
 */
const performFindById = async (db, id, { fromPrimary = false } = {}) => {
  const doc = await db
    .collection(COLLECTION_NAME)
    .findOne(
      { _id: ObjectId.createFromHexString(id) },
      fromPrimary ? FROM_PRIMARY : undefined
    )

  if (!doc) {
    return null
  }

  return validatePrnRead({ ...doc, id: doc._id.toHexString() })
}

/**
 * @param {Db} db
 * @param {string} prnNumber
 * @returns {Promise<PackagingRecyclingNote | null>}
 */
const performFindByPrnNumber = async (db, prnNumber) => {
  const doc = await db.collection(COLLECTION_NAME).findOne({ prnNumber })

  if (!doc) {
    return null
  }

  return validatePrnRead({ ...doc, id: doc._id.toHexString() })
}

/**
 * @typedef {Omit<PackagingRecyclingNote, 'id'>} CreatePrnInput
 */

/**
 * @param {Db} db
 * @param {CreatePrnInput} prn
 * @returns {Promise<PackagingRecyclingNote>}
 */
const performCreate = async (db, prn) => {
  const validated = validatePrnInsert(prn)
  const result = await db.collection(COLLECTION_NAME).insertOne(validated)

  return {
    ...validated,
    id: result.insertedId.toHexString()
  }
}

/**
 * @param {Db} db
 * @param {import('./port.js').AccreditationNumbers} accreditation
 * @returns {Promise<PackagingRecyclingNote[]>}
 */
const performFindByAccreditation = async (
  db,
  { organisationNumber, registrationNumber, accreditationNumber }
) => {
  const docs = await db
    .collection(COLLECTION_NAME)
    .find({
      'organisation.organisationNumber': organisationNumber,
      'registration.registrationNumber': registrationNumber,
      'accreditation.accreditationNumber': accreditationNumber,
      'status.currentStatus': { $ne: PRN_STATUS.DELETED }
    })
    .toArray()

  return docs.map((doc) =>
    validatePrnRead({ ...doc, id: doc._id.toHexString() })
  )
}

/**
 * A note id reaches this repository from a stored waste-balance ledger event,
 * whose schema constrains the id to a string and no further. Anything that is
 * not a document id cannot name a stored note, so it is dropped rather than
 * handed to the driver, which would throw on it.
 *
 * @param {string} id
 * @returns {boolean}
 */
const isDocumentId = (id) => /^[0-9a-f]{24}$/i.test(id)

/**
 * @param {Db} db
 * @param {FindByIdsParams} params
 * @returns {Promise<PackagingRecyclingNote[]>}
 */
const performFindByIds = async (
  db,
  { organisationNumber, registrationNumber, accreditationNumber, ids }
) => {
  const documentIds = ids
    .filter(isDocumentId)
    .map((id) => ObjectId.createFromHexString(id))

  if (documentIds.length === 0) {
    return []
  }

  const docs = await db
    .collection(COLLECTION_NAME)
    .find({
      _id: { $in: documentIds },
      'organisation.organisationNumber': organisationNumber,
      'registration.registrationNumber': registrationNumber,
      'accreditation.accreditationNumber': accreditationNumber,
      'status.currentStatus': { $ne: PRN_STATUS.DELETED }
    })
    .toArray()

  return docs.map((doc) =>
    validatePrnRead({ ...doc, id: doc._id.toHexString() })
  )
}

/**
 * @param {OrganisationNumber[]} excludeOrganisationNumbers
 * @returns {(params: Omit<FindByStatusParams, 'limit'>) => Filter<Document>}
 */
const buildFindByStatusFilter =
  (excludeOrganisationNumbers) =>
  ({ cursor, dateFrom, dateTo, statuses }) => {
    /** @type {Filter<Document>} */
    const filter = {}

    if (cursor) {
      filter._id = { $gt: ObjectId.createFromHexString(cursor) }
    }

    filter['status.currentStatus'] = { $in: statuses }

    if (dateFrom || dateTo) {
      /** @type {Record<string, Date>} */
      const dateCondition = {}
      if (dateFrom) {
        dateCondition.$gte = dateFrom
      }
      if (dateTo) {
        dateCondition.$lte = dateTo
      }
      filter['status.currentStatusAt'] = dateCondition
    }

    if (excludeOrganisationNumbers.length) {
      filter['organisation.organisationNumber'] = {
        $nin: excludeOrganisationNumbers
      }
    }

    return filter
  }

/**
 * @param {Db} db
 * @param {OrganisationNumber[]} excludeOrganisationNumbers
 * @returns {(params: FindByStatusParams) => Promise<PaginatedResult>}
 */
const performFindByStatus = (db, excludeOrganisationNumbers) => {
  const buildFilter = buildFindByStatusFilter(excludeOrganisationNumbers)

  return async (params) => {
    const docs = await db
      .collection(COLLECTION_NAME)
      .find(buildFilter(params))
      .sort({ _id: 1 })
      .limit(params.limit + 1)
      .toArray()

    const hasMore = docs.length > params.limit
    const items = hasMore ? docs.slice(0, params.limit) : docs

    return {
      items: items.map((doc) =>
        validatePrnRead({ ...doc, id: doc._id.toHexString() })
      ),
      nextCursor: hasMore
        ? /** @type {WithId<Document>} */ (items.at(-1))._id.toHexString()
        : null,
      hasMore
    }
  }
}

/**
 * Totals in two passes: first per accreditation and status, then folding each
 * accreditation's statuses into one document.
 *
 * @param {Db} db
 * @param {SumTonnageByAccreditationParams} params
 * @returns {Promise<AccreditationTonnage[]>}
 */
const performSumTonnageByAccreditation = async (db, { excludeStatuses }) => {
  const totals = await db
    .collection(COLLECTION_NAME)
    .aggregate([
      { $match: { 'status.currentStatus': { $nin: excludeStatuses } } },
      {
        $group: {
          _id: {
            organisationNumber: '$organisation.organisationNumber',
            registrationNumber: '$registration.registrationNumber',
            accreditationNumber: '$accreditation.accreditationNumber',
            year: '$accreditation.accreditationYear',
            status: '$status.currentStatus'
          },
          tonnage: { $sum: '$tonnage' }
        }
      },
      {
        $group: {
          _id: {
            organisationNumber: '$_id.organisationNumber',
            registrationNumber: '$_id.registrationNumber',
            accreditationNumber: '$_id.accreditationNumber',
            year: '$_id.year'
          },
          tonnageByStatus: { $push: { k: '$_id.status', v: '$tonnage' } }
        }
      },
      {
        $project: {
          _id: 0,
          numbers: '$_id',
          tonnageByStatus: { $arrayToObject: '$tonnageByStatus' }
        }
      }
    ])
    .toArray()

  return /** @type {AccreditationTonnage[]} */ (totals)
}

/**
 * CAS guard that lets a write through only when it does not move the watermark
 * backwards. An omitted watermark passes only while the PRN carries none (the
 * pre-migration path); once a PRN has a watermark every write must supply one,
 * and it must be greater than or equal to the stored value. A missing stored
 * value defaults to the incoming one so the migrating write always passes.
 *
 * @param {number | undefined} lastAppliedEventNumber
 */
const watermarkNotRegressing = (lastAppliedEventNumber) =>
  lastAppliedEventNumber === undefined
    ? { $eq: [{ $ifNull: ['$lastAppliedEventNumber', null] }, null] }
    : {
        $gte: [
          lastAppliedEventNumber,
          { $ifNull: ['$lastAppliedEventNumber', lastAppliedEventNumber] }
        ]
      }

/**
 * Logs a stale write to a PRN, and gives the 409 to throw.
 *
 * @param {TypedLogger} logger
 * @param {string} id
 * @param {number} expectedVersion
 * @returns {(currentVersion: number) => Error}
 */
const versionConflict = (logger, id, expectedVersion) => (currentVersion) => {
  const versionConflictError = new Error(
    `Version conflict: attempted to update PRN ${id} with version ${expectedVersion} but current version is ${currentVersion}`
  )
  logger.error({
    err: versionConflictError,
    message: `Version conflict detected for PRN ${id}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.DB,
      action: LOGGING_EVENT_ACTIONS.VERSION_CONFLICT_DETECTED,
      reference: id
    }
  })
  return Boom.conflict(versionConflictError.message, {
    kind: PRN_VERSION_CONFLICT
  })
}

/**
 * Writes a PRN at `version`, never moving its watermark backwards, and
 * returns it as written. Resolves null when the PRN does not exist, and
 * throws 409 when it is at another version.
 *
 * A PRN at `version` that the watermark guard refuses is a coding error, not a
 * lost race: the caller held the current version yet failed to carry a
 * migrated PRN's watermark forward. It throws 500.
 *
 * @param {Db} db
 * @param {TypedLogger} logger
 * @param {{
 *   id: string,
 *   version: number,
 *   lastAppliedEventNumber: number | undefined,
 *   change: VersionedChange
 * }} write
 * @returns {Promise<PackagingRecyclingNote | null>}
 */
const writePrnAtVersion = async (
  db,
  logger,
  { id, version, lastAppliedEventNumber, change }
) => {
  const written = await writeAtVersion(db.collection(COLLECTION_NAME), {
    filter: { _id: ObjectId.createFromHexString(id) },
    version,
    ...change,
    guard: watermarkNotRegressing(lastAppliedEventNumber),
    conflict: versionConflict(logger, id, version),
    refused: (current) =>
      throwWatermarkRegression(
        id,
        current.lastAppliedEventNumber,
        lastAppliedEventNumber,
        logger
      )
  })

  return (
    written && validatePrnRead({ ...written, id: written._id.toHexString() })
  )
}

/**
 * @param {Db} db
 * @param {TypedLogger} logger
 * @param {UpdateStatusParams} params
 * @returns {Promise<PackagingRecyclingNote | null>}
 */
const performUpdateStatus = async (
  db,
  logger,
  {
    id,
    version,
    status,
    updatedBy,
    updatedAt,
    prnNumber,
    operation,
    lastAppliedEventNumber
  }
) => {
  const setFields = {
    'status.currentStatus': status,
    'status.currentStatusAt': updatedAt,
    updatedAt,
    updatedBy
  }

  if (prnNumber) {
    setFields.prnNumber = prnNumber
  }

  if (lastAppliedEventNumber !== undefined) {
    setFields.lastAppliedEventNumber = lastAppliedEventNumber
  }

  if (operation) {
    setFields[`status.${operation.slot}`] = {
      at: operation.at,
      by: operation.by
    }
  }

  try {
    return await writePrnAtVersion(db, logger, {
      id,
      version,
      lastAppliedEventNumber,
      change: {
        update: {
          $set: setFields,
          $push: {
            'status.history': { status, at: updatedAt, by: updatedBy }
          }
        }
      }
    })
  } catch (error) {
    if (
      error.code === MONGODB_DUPLICATE_KEY_ERROR_CODE &&
      error.keyPattern?.prnNumber
    ) {
      throw new PrnNumberConflictError(prnNumber)
    }
    throw error
  }
}

/**
 * Stamps only the stream watermark, under the same version CAS and
 * monotonic-watermark guard as the other writes. It sets no status, history or
 * audit fields, so a benign watermark-behind projection is brought current
 * without the churn a full fold would inflict. A missed CAS resolves to a 404, a
 * 409 version conflict or a 500 watermark regression, exactly as elsewhere.
 *
 * @param {Db} db
 * @param {TypedLogger} logger
 * @param {UpdateWatermarkParams} params
 * @returns {Promise<PackagingRecyclingNote | null>}
 */
const performUpdateWatermark = (
  db,
  logger,
  { id, version, lastAppliedEventNumber }
) =>
  writePrnAtVersion(db, logger, {
    id,
    version,
    lastAppliedEventNumber,
    change: { update: { $set: { lastAppliedEventNumber } } }
  })

/**
 * @param {Db} db
 * @param {TypedLogger} logger
 * @param {PersistProjectionParams} params
 * @returns {Promise<PackagingRecyclingNote | null>}
 */
const performPersistProjection = async (
  db,
  logger,
  { projection, expectedVersion }
) => {
  // The stored version is the optimistic-concurrency token, owned by the
  // compare-and-set, so whatever version the projection content carries is
  // ignored.
  const { id, version: _version, ...content } = projection

  try {
    return await writePrnAtVersion(db, logger, {
      id,
      version: expectedVersion,
      lastAppliedEventNumber: projection.lastAppliedEventNumber,
      change: { replacement: content }
    })
  } catch (error) {
    if (
      error.code === MONGODB_DUPLICATE_KEY_ERROR_CODE &&
      error.keyPattern?.prnNumber
    ) {
      throw new PrnNumberConflictError(projection.prnNumber)
    }
    throw error
  }
}

/**
 * @param {Db} db
 * @param {Iterable<OrganisationNumber>} excludeOrganisationNumbers
 * @returns {Promise<PackagingRecyclingNotesRepositoryFactory>}
 */
export const createMongoPackagingRecyclingNotesRepository = async (
  db,
  excludeOrganisationNumbers
) => {
  await ensureCollection(db)

  return (/** @type {TypedLogger} */ logger) => ({
    create: (prn) => performCreate(db, prn),
    findByAccreditation: (accreditation) =>
      performFindByAccreditation(db, accreditation),
    findByIds: (params) => performFindByIds(db, params),
    findById: (id, options) => performFindById(db, id, options),
    findByPrnNumber: (prnNumber) => performFindByPrnNumber(db, prnNumber),
    findByStatus: performFindByStatus(db, [...excludeOrganisationNumbers]),
    sumTonnageByAccreditation: (params) =>
      performSumTonnageByAccreditation(db, params),
    updateStatus: (params) => performUpdateStatus(db, logger, params),
    updateWatermark: (params) => performUpdateWatermark(db, logger, params),
    persistProjection: (params) => performPersistProjection(db, logger, params)
  })
}
