import { pickLedgerId } from '#waste-balances/repository/ledger-schema.js'

import { ONE_STATE_PER_ROW_INDEX_NAME } from '../repository/one-state-per-row-index.js'
import { SUMMARY_LOG_ROW_STATES_COLLECTION_NAME } from '../repository/mongodb.js'

/**
 * @import { Db, Document, ObjectId } from 'mongodb'
 * @import { SummaryLogFileId } from '#summary-logs/domain/ids.js'
 * @import { DuplicatedRow, StoredRowState } from './duplicated-row.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 */

const DUPLICATES_STORED_ERROR = 'CannotConvertIndexToUnique'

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
 * The ids of every document that shares a row and summary log with another.
 * Asking MongoDB to make the one-state-per-row index unique as a dry run reads
 * only the index and changes nothing, and it answers with each such group.
 *
 * @param {Db} db
 * @returns {Promise<ObjectId[]>}
 */
const findDuplicatedDocumentIds = async (db) => {
  try {
    await db.command({
      collMod: SUMMARY_LOG_ROW_STATES_COLLECTION_NAME,
      index: { name: ONE_STATE_PER_ROW_INDEX_NAME, unique: true },
      dryRun: true
    })
    return []
  } catch (error) {
    if (error.codeName !== DUPLICATES_STORED_ERROR) {
      throw error
    }
    const ids = error.errorResponse.violations.flatMap(
      (/** @type {{ ids: ObjectId[] }} */ { ids }) => ids
    )
    return [
      ...new Map(
        ids.map((/** @type {ObjectId} */ id) => [id.toHexString(), id])
      ).values()
    ]
  }
}

/**
 * @param {Db} db
 * @param {ObjectId[]} ids
 * @returns {Promise<Document[]>}
 */
const readDocuments = async (db, ids) => {
  const collection = db.collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
  const documents = []
  for (let start = 0; start < ids.length; start += READ_BATCH_SIZE) {
    const batch = ids.slice(start, start + READ_BATCH_SIZE)
    documents.push(
      ...(await collection
        .find({ _id: { $in: batch } }, { projection: STATE_PROJECTION })
        .sort({ _id: 1 })
        .toArray())
    )
  }
  return documents
}

/**
 * @param {Document} document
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

/** @param {Document} document */
const rowKey = (document) =>
  JSON.stringify([
    document.organisationNumber,
    document.registrationNumber,
    document.accreditationNumber,
    document.year,
    document.wasteRecordType,
    document.rowId
  ])

/**
 * @param {Document[]} documents
 * @returns {Document[][]}
 */
const groupByRow = (documents) => {
  /** @type {Map<string, Document[]>} */
  const groups = new Map()
  for (const document of documents) {
    const key = rowKey(document)
    groups.set(key, [...(groups.get(key) ?? []), document])
  }
  return [...groups.values()]
}

/**
 * @param {Document[]} documents - the states of one row
 * @returns {DuplicatedRow[]}
 */
const duplicatesOfRow = (documents) => {
  const [first] = documents
  const fileIds = [
    ...new Set(documents.flatMap(({ summaryLogIds }) => summaryLogIds))
  ].sort((a, b) => a.localeCompare(b))
  return fileIds.flatMap((fileId) => {
    const states = documents.filter(({ summaryLogIds }) =>
      summaryLogIds.includes(fileId)
    )
    return states.length > 1
      ? [
          {
            fileId: /** @type {SummaryLogFileId} */ (fileId),
            ledgerId: pickLedgerId(/** @type {WasteBalanceLedgerId} */ (first)),
            wasteRecordType: first.wasteRecordType,
            rowId: first.rowId,
            states: states.map(toStoredRowState)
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
 * @returns {Promise<DuplicatedRow[]>}
 */
export const findDuplicatedRows = async (db) => {
  const ids = await findDuplicatedDocumentIds(db)
  const documents = await readDocuments(db, ids)
  return groupByRow(documents).flatMap(duplicatesOfRow)
}
