/** @import { FindParams, SystemLog, SystemLogsRepositoryFactory } from './port.js' */
/** @import { LaggingStore, LaggingStores } from '#common/helpers/lagging-store.js' */

import { createLaggingStores } from '#common/helpers/lagging-store.js'
import {
  SUMMARY_LOG_SUB_CATEGORY,
  SUMMARY_LOG_SUBMIT_ACTION
} from '../domain/summary-log-submission.js'
import { buildPage } from './pagination.js'

/** @typedef {LaggingStore<Array<SystemLog & { _internalId: number }>>} Storage */

/** Encode a numeric ID as a 24-char hex string (matching ObjectId format) */
const toHexCursor = (id) => id.toString(16).padStart(24, '0')

/** Decode a 24-char hex cursor back to a numeric ID */
const fromHexCursor = (cursor) => Number.parseInt(cursor, 16)

/**
 * @param {Storage} storage
 * @param {{ nextId: number }} state
 * @returns {(systemLogs: SystemLog[]) => Promise<void>}
 */
const performInsertMany = (storage, state) => async (systemLogs) => {
  storage.write((primary) => {
    for (const systemLog of systemLogs) {
      primary.push({ ...systemLog, _internalId: state.nextId })
      state.nextId++
    }
  })
}

/**
 * @param {Storage} storage
 * @param {{ nextId: number }} state
 * @returns {(systemLog: SystemLog) => Promise<void>}
 */
const performInsert = (storage, state) => async (systemLog) =>
  performInsertMany(storage, state)([systemLog])

/** @param {Storage} storage */
const performFind =
  (storage) =>
  async (
    /** @type {FindParams} */ {
      organisationId,
      organisationNumber,
      userId,
      subCategory,
      limit,
      cursor,
      direction
    }
  ) => {
    const isPrev = direction === 'prev'

    /** @param {{ organisationId?: string, organisationNumber?: string } | undefined} context */
    const isOrganisations = (context) =>
      (organisationId !== undefined &&
        context?.organisationId === organisationId) ||
      (organisationNumber !== undefined &&
        context?.organisationNumber === organisationNumber)

    let results = storage.secondary().filter((item) => {
      if (
        (organisationId || organisationNumber) &&
        !isOrganisations(item.context)
      ) {
        return false
      }
      if (userId && item.createdBy?.id !== userId) {
        return false
      }
      if (subCategory && item.event?.subCategory !== subCategory) {
        return false
      }
      return true
    })

    if (cursor) {
      const cursorId = fromHexCursor(cursor)
      results = results.filter((item) =>
        isPrev ? item._internalId > cursorId : item._internalId < cursorId
      )
    }

    // Forward: newest first. Backward: oldest first, so the slice keeps
    // the rows nearest the cursor; reversed afterwards for display.
    results.sort((a, b) =>
      isPrev ? a._internalId - b._internalId : b._internalId - a._internalId
    )

    const { page, hasNext, hasPrev, nextCursor, prevCursor } = buildPage(
      results,
      {
        limit,
        isPrev,
        hasCursor: Boolean(cursor),
        toCursor: (item) => toHexCursor(item._internalId)
      }
    )

    return {
      systemLogs: page.map(({ _internalId, ...rest }) => rest),
      hasNext,
      hasPrev,
      nextCursor,
      prevCursor
    }
  }

/** @param {Storage} storage */
const performFindSummaryLogSubmitActors =
  (storage) => async (summaryLogIds) => {
    const idSet = new Set(summaryLogIds)
    return storage
      .secondary()
      .filter(
        (item) =>
          idSet.has(item.context?.summaryLogId) &&
          item.event?.subCategory === SUMMARY_LOG_SUB_CATEGORY &&
          item.event?.action === SUMMARY_LOG_SUBMIT_ACTION
      )
      .sort((a, b) => b._internalId - a._internalId)
      .map((item) => ({
        summaryLogId: item.context.summaryLogId,
        createdBy: item.createdBy
      }))
  }

/**
 * Create an in-memory system logs repository, whose reads lag every write as
 * reads from a MongoDB secondary do.
 *
 * @param {LaggingStores} [laggingStores] - the test's lagging stores, which it
 *   releases to let the reads catch up
 * @returns {SystemLogsRepositoryFactory}
 */
export function createInMemorySystemLogsRepository(
  laggingStores = createLaggingStores()
) {
  /** @type {Storage} */
  const storage = laggingStores.createStore([])
  const state = { nextId: 1 }

  return () => ({
    insert: performInsert(storage, state),
    insertMany: performInsertMany(storage, state),
    find: performFind(storage),
    findSummaryLogSubmitActors: performFindSummaryLogSubmitActors(storage)
  })
}
