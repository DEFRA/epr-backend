import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'
import { prnLedgerId } from '#packaging-recycling-notes/domain/ledger-id.js'
import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import Boom from '@hapi/boom'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { ObjectId } from 'mongodb'
import { PrnNumberConflictError, PRN_VERSION_CONFLICT } from './port.js'
import { validatePrnInsert } from './validation.js'
import {
  isWatermarkRegression,
  throwWatermarkRegression
} from './watermark-guard.js'

/** @import { TypedLogger } from '#common/hapi-types.js' */
/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { PackagingRecyclingNote } from '../domain/model.js' */
/** @import { AccreditationNumbers, AccreditationTonnage, FindByIdsParams, FindByStatusParams, PackagingRecyclingNotesRepositoryFactory, PaginatedResult, SumTonnageByAccreditationParams, PersistProjectionParams, UpdateStatusParams, UpdateWatermarkParams } from './port.js' */

/** @import { LaggingStore, LaggingStores } from '#common/helpers/lagging-store.js' */

/** @typedef {LaggingStore<Map<string, PackagingRecyclingNote>>} Storage */

/**
 * @param {Storage} storage
 * @returns {import('./port.js').PackagingRecyclingNotesRepository['findById']}
 */
const performFindById =
  (storage) =>
  async (id, { fromPrimary = false } = {}) => {
    const prn = (fromPrimary ? storage.primary : storage.secondary()).get(id)
    return prn ? structuredClone(prn) : null
  }

/**
 * @param {Storage} storage
 * @returns {(prnNumber: string) => Promise<PackagingRecyclingNote | null>}
 */
const performFindByPrnNumber = (storage) => async (prnNumber) => {
  for (const prn of storage.secondary().values()) {
    if (prn.prnNumber === prnNumber) {
      return structuredClone(prn)
    }
  }
  return null
}

/**
 * @param {Storage} storage
 * @returns {(prn: Omit<PackagingRecyclingNote, 'id'>) => Promise<PackagingRecyclingNote>}
 */
const performCreate = (storage) => async (prn) => {
  const validated = validatePrnInsert(prn)
  const id = new ObjectId().toHexString()
  const prnWithId = { ...validated, id }
  storage.write((primary) => primary.set(id, structuredClone(prnWithId)))
  return structuredClone(prnWithId)
}

/**
 * @param {string} id
 * @param {number} expected
 * @param {number} actual
 */
const buildVersionConflictError = (id, expected, actual) =>
  new Error(
    `Version conflict: attempted to update PRN ${id} with version ${expected} but current version is ${actual}`
  )

/**
 * Throws the tagged version conflict a CAS write raises when the stored version
 * has moved on. Centralised so the message, log event and error stay identical
 * across the adapter's writes, matching the mongo adapter's guard.
 *
 * @param {TypedLogger} logger
 * @param {string} id
 * @param {number} expectedVersion
 * @param {number} actualVersion
 */
const assertVersion = (logger, id, expectedVersion, actualVersion) => {
  if (actualVersion === expectedVersion) {
    return
  }
  const conflictError = buildVersionConflictError(
    id,
    expectedVersion,
    actualVersion
  )
  logger.error({
    err: conflictError,
    message: `Version conflict detected for PRN ${id}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.DB,
      action: LOGGING_EVENT_ACTIONS.VERSION_CONFLICT_DETECTED,
      reference: id
    }
  })
  throw Boom.conflict(conflictError.message, { kind: PRN_VERSION_CONFLICT })
}

/**
 * @param {string} id
 * @param {number | undefined} storedEventNumber
 * @param {number | undefined} incomingEventNumber
 * @param {TypedLogger} logger
 */
const enforceMonotonicWatermark = (
  id,
  storedEventNumber,
  incomingEventNumber,
  logger
) => {
  if (isWatermarkRegression(storedEventNumber, incomingEventNumber)) {
    throwWatermarkRegression(id, storedEventNumber, incomingEventNumber, logger)
  }
}

/**
 * @param {Storage} storage
 * @returns {(params: SumTonnageByAccreditationParams) => Promise<AccreditationTonnage[]>}
 */
const performSumTonnageByAccreditation =
  (storage) =>
  async ({ excludeStatuses }) => {
    /** @type {Map<string, AccreditationTonnage>} */
    const totals = new Map()
    for (const prn of storage.secondary().values()) {
      const status = prn.status.currentStatus
      if (excludeStatuses.includes(status)) {
        continue
      }
      const numbers = prnLedgerId(prn)
      const key = JSON.stringify(numbers)
      const total = totals.get(key) ?? { numbers, tonnageByStatus: {} }
      total.tonnageByStatus[status] =
        (total.tonnageByStatus[status] ?? 0) + prn.tonnage
      totals.set(key, total)
    }
    return [...totals.values()]
  }

/**
 * @param {PackagingRecyclingNote} prn
 * @param {AccreditationNumbers} accreditation
 */
const isLiveUnderAccreditation = (
  prn,
  { organisationNumber, registrationNumber, accreditationNumber }
) =>
  prn.organisation.organisationNumber === organisationNumber &&
  prn.registration.registrationNumber === registrationNumber &&
  prn.accreditation.accreditationNumber === accreditationNumber &&
  prn.status?.currentStatus !== PRN_STATUS.DELETED

/**
 * @param {Storage} storage
 * @returns {(accreditation: AccreditationNumbers) => Promise<PackagingRecyclingNote[]>}
 */
const performFindByAccreditation = (storage) => async (accreditation) =>
  [...storage.secondary().values()]
    .filter((prn) => isLiveUnderAccreditation(prn, accreditation))
    .map((prn) => structuredClone(prn))

/**
 * @param {Storage} storage
 * @returns {(params: FindByIdsParams) => Promise<PackagingRecyclingNote[]>}
 */
const performFindByIds =
  (storage) =>
  async ({ ids, ...accreditation }) => {
    const wanted = new Set(ids)
    return [...storage.secondary().values()]
      .filter(
        (prn) =>
          wanted.has(prn.id) && isLiveUnderAccreditation(prn, accreditation)
      )
      .map((prn) => structuredClone(prn))
  }

/**
 * @param {PackagingRecyclingNote['status']['currentStatusAt']} statusAt
 * @param {FindByStatusParams['dateFrom']} dateFrom
 * @param {FindByStatusParams['dateTo']} dateTo
 * @returns {boolean}
 */
const matchesDateRange = (statusAt, dateFrom, dateTo) => {
  if (!dateFrom && !dateTo) {
    return true
  }
  if (dateFrom && statusAt < dateFrom) {
    return false
  }
  if (dateTo && statusAt > dateTo) {
    return false
  }
  return true
}

/**
 * @param {ReadonlySet<OrganisationNumber>} excludeOrganisationNumbers
 * @returns {(params: Omit<FindByStatusParams, 'limit'>) =>
 *   (prn: PackagingRecyclingNote) => boolean}
 */
const buildFindByStatusFilter =
  (excludeOrganisationNumbers) =>
  ({ cursor, dateFrom, dateTo, statuses }) =>
  (prn) => {
    if (!statuses.includes(prn.status.currentStatus)) {
      return false
    }
    if (cursor && prn.id.localeCompare(cursor) <= 0) {
      return false
    }
    if (!matchesDateRange(prn.status.currentStatusAt, dateFrom, dateTo)) {
      return false
    }
    if (excludeOrganisationNumbers.has(prn.organisation.organisationNumber)) {
      return false
    }

    return true
  }

/**
 * @param {Storage} storage
 * @param {ReadonlySet<OrganisationNumber>} excludeOrganisationNumbers
 * @returns {(params: FindByStatusParams) => Promise<PaginatedResult>}
 */
const performFindByStatus = (storage, excludeOrganisationNumbers) => {
  const buildFilter = buildFindByStatusFilter(excludeOrganisationNumbers)

  return async (params) => {
    const { limit } = params

    const matching = [...storage.secondary().values()]
      .filter(buildFilter(params))
      .map((prn) => structuredClone(prn))
      .sort((a, b) => a.id.localeCompare(b.id))

    const hasMore = matching.length > limit
    const items = matching.slice(0, limit)

    return {
      items,
      nextCursor: hasMore
        ? /** @type {PackagingRecyclingNote} */ (items.at(-1)).id
        : null,
      hasMore
    }
  }
}

/**
 * @param {Storage} storage
 * @param {TypedLogger} logger
 * @returns {(params: UpdateStatusParams) => Promise<PackagingRecyclingNote | null>}
 */
const performUpdateStatus =
  (storage, logger) =>
  async ({
    id,
    version,
    status,
    updatedBy,
    updatedAt,
    prnNumber,
    operation,
    lastAppliedEventNumber
  }) => {
    const prn = storage.primary.get(id)
    if (!prn) {
      return null
    }

    assertVersion(logger, id, version, prn.version)

    enforceMonotonicWatermark(
      id,
      prn.lastAppliedEventNumber,
      lastAppliedEventNumber,
      logger
    )

    if (prnNumber) {
      for (const existing of storage.primary.values()) {
        if (existing.id !== id && existing.prnNumber === prnNumber) {
          throw new PrnNumberConflictError(prnNumber)
        }
      }
    }

    const statusUpdate = {
      ...prn.status,
      currentStatus: status,
      currentStatusAt: updatedAt,
      history: [...prn.status.history, { status, at: updatedAt, by: updatedBy }]
    }

    if (operation) {
      statusUpdate[operation.slot] = { at: operation.at, by: operation.by }
    }

    const updated = {
      ...prn,
      version: prn.version + 1,
      updatedBy,
      updatedAt,
      status: statusUpdate
    }

    if (prnNumber) {
      updated.prnNumber = prnNumber
    }

    if (lastAppliedEventNumber !== undefined) {
      updated.lastAppliedEventNumber = lastAppliedEventNumber
    }

    storage.write((primary) => primary.set(id, structuredClone(updated)))
    return structuredClone(updated)
  }

/**
 * @param {Storage} storage
 * @param {TypedLogger} logger
 * @returns {(params: UpdateWatermarkParams) => Promise<PackagingRecyclingNote | null>}
 */
const performUpdateWatermark =
  (storage, logger) =>
  async ({ id, version, lastAppliedEventNumber }) => {
    const prn = storage.primary.get(id)
    if (!prn) {
      return null
    }

    assertVersion(logger, id, version, prn.version)

    enforceMonotonicWatermark(
      id,
      prn.lastAppliedEventNumber,
      lastAppliedEventNumber,
      logger
    )

    const updated = {
      ...prn,
      version: prn.version + 1,
      lastAppliedEventNumber
    }

    storage.write((primary) => primary.set(id, structuredClone(updated)))
    return structuredClone(updated)
  }

/**
 * @param {Storage} storage
 * @param {TypedLogger} logger
 * @returns {(params: PersistProjectionParams) => Promise<PackagingRecyclingNote | null>}
 */
const performPersistProjection =
  (storage, logger) =>
  async ({ projection, expectedVersion }) => {
    const id = projection.id
    const existing = storage.primary.get(id)
    if (!existing) {
      return null
    }

    assertVersion(logger, id, expectedVersion, existing.version)

    enforceMonotonicWatermark(
      id,
      existing.lastAppliedEventNumber,
      projection.lastAppliedEventNumber,
      logger
    )

    if (projection.prnNumber) {
      for (const other of storage.primary.values()) {
        if (other.id !== id && other.prnNumber === projection.prnNumber) {
          throw new PrnNumberConflictError(projection.prnNumber)
        }
      }
    }

    const persisted = { ...projection, id, version: expectedVersion + 1 }
    storage.write((primary) => primary.set(id, structuredClone(persisted)))
    return structuredClone(persisted)
  }

/**
 * Create an in-memory PRN repository, whose reads lag every write as reads
 * from a MongoDB secondary do. `initialData` can be read straight away.
 *
 * @param {PackagingRecyclingNote[]} [initialData]
 * @param {Iterable<OrganisationNumber>} [excludeOrganisationNumbers]
 * @param {LaggingStores} [laggingStores] - the test's lagging stores, which it
 *   releases to let the reads catch up
 * @returns {PackagingRecyclingNotesRepositoryFactory}
 */
export function createInMemoryPackagingRecyclingNotesRepository(
  initialData = [],
  excludeOrganisationNumbers = [],
  laggingStores = createLaggingStores()
) {
  /** @type {Storage} */
  const storage = laggingStores.createStore(
    new Map(
      initialData.map((prn) => [
        prn.id,
        structuredClone({ ...prn, version: prn.version ?? 1, id: prn.id })
      ])
    )
  )

  return (/** @type {TypedLogger} */ logger) => ({
    create: performCreate(storage),
    findByAccreditation: performFindByAccreditation(storage),
    findByIds: performFindByIds(storage),
    findById: performFindById(storage),
    findByPrnNumber: performFindByPrnNumber(storage),
    findByStatus: performFindByStatus(
      storage,
      new Set(excludeOrganisationNumbers)
    ),
    sumTonnageByAccreditation: performSumTonnageByAccreditation(storage),
    updateStatus: performUpdateStatus(storage, logger),
    updateWatermark: performUpdateWatermark(storage, logger),
    persistProjection: performPersistProjection(storage, logger)
  })
}
