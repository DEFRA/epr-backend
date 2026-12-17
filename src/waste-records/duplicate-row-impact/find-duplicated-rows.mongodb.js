import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { pickLedgerId } from '#waste-balances/repository/ledger-schema.js'

import {
  DUPLICATES_STORED_ERROR,
  ONE_STATE_PER_ROW_INDEX_NAME
} from '../repository/one-state-per-row-index.js'
import { SUMMARY_LOG_ROW_STATES_COLLECTION_NAME } from '../repository/mongodb.js'

/**
 * @import { Collection, Db, ObjectId } from 'mongodb'
 * @import { DuplicatedRow, StoredRowState } from './duplicated-row.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 */

/**
 * A stored row state as the measurement reads it.
 *
 * @typedef {WasteBalanceLedgerId & {
 *   _id: ObjectId,
 *   wasteRecordType: DuplicatedRow['wasteRecordType'],
 *   rowId: string,
 *   summaryLogIds: string[],
 *   processingType: StoredRowState['processingType'],
 *   data: StoredRowState['data'],
 *   link?: StoredRowState['link'],
 *   classification: StoredRowState['classification']
 * }} ProjectedRowState
 */

/**
 * The duplicated rows, and whether MongoDB listed every one. It lists only
 * as many as fit in a fixed share of a response.
 *
 * @typedef {{ rows: DuplicatedRow[], complete: boolean }} DuplicatedRows
 */

/**
 * MongoDB's message when it has cut the list of documents breaking
 * uniqueness short. The error carries no other sign of it.
 */
const LIST_CUT_SHORT_MESSAGE = 'Too many conflicting documents were detected'

const READ_BATCH_SIZE = 1000

const STATE_PROJECTION = {
  organisationNumber: 1,
  registrationNumber: 1,
  accreditationNumber: 1,
  year: 1,
  wasteRecordType: 1,
  rowId: 1,
  summaryLogIds: 1,
  processingType: 1,
  data: 1,
  link: 1,
  classification: 1
}

/**
 * @typedef {{
 *   codeName: string,
 *   message: string,
 *   errorResponse: { violations: { ids: ObjectId[] }[] }
 * }} DuplicatesStoredError
 */

/**
 * @param {unknown} error
 * @returns {error is DuplicatesStoredError}
 */
const isDuplicatesStoredError = (error) =>
  error instanceof Error &&
  'codeName' in error &&
  error.codeName === DUPLICATES_STORED_ERROR

/**
 * The ids of the documents that share a row and summary log with another.
 * Asking MongoDB to make the one-state-per-row index unique as a dry run reads
 * only the index and changes nothing, and it answers with each such group.
 *
 * @param {Db} db
 * @returns {Promise<{ ids: ObjectId[], complete: boolean }>}
 */
const findDuplicatedDocumentIds = async (db) => {
  try {
    await db.command({
      collMod: SUMMARY_LOG_ROW_STATES_COLLECTION_NAME,
      index: { name: ONE_STATE_PER_ROW_INDEX_NAME, unique: true },
      dryRun: true
    })
    return { ids: [], complete: true }
  } catch (error) {
    if (!isDuplicatesStoredError(error)) {
      throw error
    }
    const violatingIds = error.errorResponse.violations.flatMap(
      ({ ids }) => ids
    )
    return {
      ids: [
        ...new Map(violatingIds.map((id) => [id.toHexString(), id])).values()
      ],
      complete: !error.message.includes(LIST_CUT_SHORT_MESSAGE)
    }
  }
}

/**
 * @param {Db} db
 * @param {ObjectId[]} ids
 * @returns {Promise<ProjectedRowState[]>}
 */
const readStates = async (db, ids) => {
  /** @type {Collection<ProjectedRowState>} */
  const collection = db.collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
  const states = []
  for (let start = 0; start < ids.length; start += READ_BATCH_SIZE) {
    const batch = ids.slice(start, start + READ_BATCH_SIZE)
    states.push(
      ...(await collection
        .find({ _id: { $in: batch } }, { projection: STATE_PROJECTION })
        .sort({ _id: 1 })
        .toArray())
    )
  }
  return states
}

/**
 * @param {ProjectedRowState} state
 * @returns {StoredRowState}
 */
const toStoredRowState = ({
  _id,
  processingType,
  data,
  link,
  classification
}) => ({
  id: _id.toHexString(),
  writtenAt: _id.getTimestamp(),
  processingType,
  data,
  ...(link && { link }),
  classification
})

/** @param {ProjectedRowState} state */
const rowKey = (state) =>
  JSON.stringify([
    state.organisationNumber,
    state.registrationNumber,
    state.accreditationNumber,
    state.year,
    state.wasteRecordType,
    state.rowId
  ])

/**
 * @param {ProjectedRowState[]} states
 * @returns {ProjectedRowState[][]}
 */
const groupByRow = (states) => {
  /** @type {Map<string, ProjectedRowState[]>} */
  const groups = new Map()
  for (const state of states) {
    const key = rowKey(state)
    const group = groups.get(key)
    if (group) {
      group.push(state)
    } else {
      groups.set(key, [state])
    }
  }
  return [...groups.values()]
}

/**
 * @param {ProjectedRowState[]} states - the states of one row
 * @returns {DuplicatedRow[]}
 */
const duplicatesOfRow = (states) => {
  const [first] = states
  const fileIds = [
    ...new Set(states.flatMap(({ summaryLogIds }) => summaryLogIds))
  ].sort((a, b) => a.localeCompare(b))
  return fileIds.flatMap((fileId) => {
    const statesInLog = states.filter(({ summaryLogIds }) =>
      summaryLogIds.includes(fileId)
    )
    return statesInLog.length > 1
      ? [
          {
            fileId: toSummaryLogFileId(fileId),
            ledgerId: pickLedgerId(first),
            wasteRecordType: first.wasteRecordType,
            rowId: first.rowId,
            states: statesInLog.map(toStoredRowState)
          }
        ]
      : []
  })
}

/**
 * Every row that holds more than one state under one summary log, once for
 * each such summary log.
 *
 * @param {Db} db
 * @returns {Promise<DuplicatedRows>}
 */
export const findDuplicatedRows = async (db) => {
  const { ids, complete } = await findDuplicatedDocumentIds(db)
  const states = await readStates(db, ids)
  return { rows: groupByRow(states).flatMap(duplicatesOfRow), complete }
}
