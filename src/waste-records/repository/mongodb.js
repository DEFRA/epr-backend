/** @import {SummaryLogFileId} from '#summary-logs/domain/ids.js' */
/** @import { Collection, Db, WriteError } from 'mongodb' */

import { createHash } from 'node:crypto'
import { MongoBulkWriteError } from 'mongodb'

/**
 * @typedef {import('./schema.js').SummaryLogRowState} SummaryLogRowState
 */

/**
 * @typedef {import('./schema.js').SummaryLogRowStateInsert} SummaryLogRowStateInsert
 */

/**
 * @typedef {import('./schema.js').SummaryLogRowStateEntry} SummaryLogRowStateEntry
 */

/**
 * @typedef {import('#waste-balances/repository/ledger-schema.js').WasteBalanceLedgerId} WasteBalanceLedgerId
 */

/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { PeriodFilter } from './period-filter.js' */

import { dropIndexIfPresent } from '#common/helpers/drop-index-if-present.js'
import { FROM_PRIMARY } from '#common/helpers/from-primary.js'
import { pickLedgerId } from '#waste-balances/repository/ledger-schema.js'
import {
  ensureOneStatePerRowIndex,
  ONE_STATE_PER_ROW_INDEX_NAME
} from './one-state-per-row-index.js'
import { monthPrefixBounds } from './period-filter.js'
import { SummaryLogRowStateConflictError } from './port.js'
import {
  validateSummaryLogRowStateInsert,
  validateSummaryLogRowStateRead
} from './validation.js'

export const SUMMARY_LOG_ROW_STATES_COLLECTION_NAME = 'summary-log-row-states'

const RETIRED_ROW_HISTORY_INDEX_NAMES = ['row_history', 'row_history_by_number']

const RETIRED_MEMBERSHIP_INDEX_NAME = 'summary_log_membership'

const RETIRED_IDENTITY_INDEX_NAMES = [
  'summary_log_row_state_identity',
  'summary_log_row_state_identity_by_number'
]

/**
 * Ensures the row-states collection exists with the indexes required by the
 * summary-log row state design: a multikey index on `summaryLogIds` then
 * `_id` for the committed-state membership query, which reads in `_id` order
 * so the planner never prefers walking the whole collection by `_id`, a
 * unique index on the summary-log-row-state identity (ledger identity and
 * year + content hash) that makes the content-addressed dedup atomic under
 * concurrent writers, and a multikey index on the ledger identity, row and
 * summary log that refuses a second state for a row in a summary log.
 *
 * Safe to call multiple times. Repeating a `createIndex` with a matching
 * specification changes nothing, and `ensureOneStatePerRowIndex` accepts its
 * index at whatever stage an earlier call left it.
 *
 * @param {Db} db
 * @returns {Promise<Collection>}
 */
export async function ensureSummaryLogRowStatesCollection(db) {
  const collection = db.collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)

  await collection.createIndex(
    { summaryLogIds: 1, _id: 1 },
    { name: 'summary_log_membership_by_id' }
  )

  await Promise.all(
    [...RETIRED_ROW_HISTORY_INDEX_NAMES, RETIRED_MEMBERSHIP_INDEX_NAME].map(
      (name) => dropIndexIfPresent(collection, name)
    )
  )

  await collection.createIndex(
    {
      organisationNumber: 1,
      registrationNumber: 1,
      accreditationNumber: 1,
      year: 1,
      rowId: 1,
      wasteRecordType: 1,
      contentHash: 1
    },
    { name: 'summary_log_row_state_identity_by_year', unique: true }
  )

  await Promise.all(
    RETIRED_IDENTITY_INDEX_NAMES.map((name) =>
      dropIndexIfPresent(collection, name)
    )
  )

  await ensureOneStatePerRowIndex(db, collection)

  return collection
}

const toSummaryLogRowState = (doc) => {
  const { _id, contentHash: _contentHash, ...rest } = doc
  return validateSummaryLogRowStateRead({ id: _id.toString(), ...rest })
}

/**
 * Recursively orders object keys so that two semantically equal waste record
 * states serialise to the same string, making the content hash independent of
 * property insertion order.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
const canonicalise = (value) => {
  if (Array.isArray(value)) {
    return value.map(canonicalise)
  }
  if (value !== null && typeof value === 'object') {
    return Object.keys(value)
      .sort((a, b) => (a > b ? 1 : -1))
      .reduce((ordered, key) => {
        ordered[key] = canonicalise(
          /** @type {Record<string, unknown>} */ (value)[key]
        )
        return ordered
      }, /** @type {Record<string, unknown>} */ ({}))
  }
  return value
}

/**
 * @param {SummaryLogRowStateInsert} candidate
 * @returns {string}
 */
const hashSummaryLogRowState = (candidate) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        canonicalise({
          processingType: candidate.processingType,
          data: candidate.data,
          ...(candidate.link && { link: candidate.link }),
          classification: candidate.classification
        })
      )
    )
    .digest('hex')

/**
 * Builds the content-addressed identity filter for a row state — exactly the
 * fields of the unique `summary_log_row_state_identity_by_year` index. Using the unique
 * key as the upsert filter is what makes concurrent writers converge on a
 * single document: MongoDB retries the upsert against the winning insert
 * instead of surfacing a duplicate-key error.
 *
 * @param {SummaryLogRowStateInsert} candidate
 * @param {string} contentHash
 */
const buildIdentityFilter = (candidate, contentHash) => ({
  ...pickLedgerId(candidate),
  rowId: candidate.rowId,
  wasteRecordType: candidate.wasteRecordType,
  contentHash
})

/**
 * The row states a ledger holds at one summary log — the filter behind both
 * the read model's query and the write path's one-state-per-row check. A row
 * state belongs to the ledger that wrote it, so the summary log alone does not
 * identify it.
 *
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {SummaryLogFileId} summaryLogId
 */
const buildSummaryLogFilter = (ledgerId, summaryLogId) => ({
  ...pickLedgerId(ledgerId),
  summaryLogIds: summaryLogId
})

/**
 * @param {SummaryLogRowStateInsert} candidate
 * @param {string} contentHash
 * @param {SummaryLogFileId} summaryLogId
 */
const buildUpsertOperation = (candidate, contentHash, summaryLogId) => ({
  updateOne: {
    filter: buildIdentityFilter(candidate, contentHash),
    // Identity fields materialise from the filter on insert, so they stay out
    // of $setOnInsert to avoid the filter/setOnInsert path conflict.
    update: {
      $setOnInsert: {
        processingType: candidate.processingType,
        data: candidate.data,
        ...(candidate.link && { link: candidate.link }),
        classification: candidate.classification
      },
      $addToSet: { summaryLogIds: summaryLogId }
    },
    upsert: true
  }
})

/**
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {SummaryLogRowStateEntry} entry
 * @param {SummaryLogFileId} summaryLogId
 */
const prepareRowState = (ledgerId, entry, summaryLogId) => {
  const candidate = validateSummaryLogRowStateInsert({
    ...ledgerId,
    wasteRecordType: entry.wasteRecordType,
    rowId: entry.rowId,
    processingType: entry.processingType,
    data: entry.data,
    ...(entry.link && { link: entry.link }),
    classification: entry.classification,
    summaryLogIds: [summaryLogId]
  })
  return { candidate, contentHash: hashSummaryLogRowState(candidate) }
}

/** @param {{ wasteRecordType: string, rowId: string }} row */
const rowKey = ({ wasteRecordType, rowId }) =>
  JSON.stringify([wasteRecordType, rowId])

/**
 * @param {Collection} collection
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {{ candidate: SummaryLogRowStateInsert, contentHash: string }[]} prepared
 * @param {SummaryLogFileId} summaryLogId
 */
const assertOneStatePerRow = async (
  collection,
  ledgerId,
  prepared,
  summaryLogId
) => {
  const held = await collection
    .find(buildSummaryLogFilter(ledgerId, summaryLogId), {
      ...FROM_PRIMARY,
      projection: { _id: 0, wasteRecordType: 1, rowId: 1, contentHash: 1 }
    })
    .toArray()
  const hashByRow = new Map(
    held.map(({ wasteRecordType, rowId, contentHash }) => [
      rowKey({ wasteRecordType, rowId }),
      contentHash
    ])
  )

  for (const { candidate, contentHash } of prepared) {
    const key = rowKey(candidate)
    const heldHash = hashByRow.get(key)
    if (heldHash !== undefined && heldHash !== contentHash) {
      throw new SummaryLogRowStateConflictError(summaryLogId, candidate)
    }
    hashByRow.set(key, contentHash)
  }
}

const MONGODB_DUPLICATE_KEY_ERROR_CODE = 11000

/**
 * @param {WriteError} writeError
 */
const isSecondStateRefused = ({ code, errmsg }) =>
  code === MONGODB_DUPLICATE_KEY_ERROR_CODE &&
  errmsg?.includes(`index: ${ONE_STATE_PER_ROW_INDEX_NAME} `)

/**
 * The first of a bulk write's operations that the one-state-per-row index
 * refused, when that index refused every operation that failed. A write error
 * names its index only in its message.
 *
 * @param {unknown} error
 * @returns {WriteError | undefined}
 */
const findSecondStateRefused = (error) => {
  if (!(error instanceof MongoBulkWriteError)) {
    return undefined
  }
  const writeErrors = [error.writeErrors].flat()
  return writeErrors.every(isSecondStateRefused) ? writeErrors[0] : undefined
}

/**
 * Runs the upserts, and answers the first one the one-state-per-row index
 * refused, if any.
 *
 * @param {Collection} collection
 * @param {import('mongodb').AnyBulkWriteOperation[]} operations
 * @returns {Promise<WriteError | undefined>}
 */
const attemptUpserts = async (collection, operations) => {
  try {
    await collection.bulkWrite(operations, { ordered: false })
    return undefined
  } catch (error) {
    const refused = findSecondStateRefused(error)
    if (refused) {
      return refused
    }
    throw error
  }
}

/**
 * Runs the upserts, and runs them once more if the one-state-per-row index
 * refused any. MongoDB checks unique indexes in the order they were built, and
 * retries a racing upsert itself only when the identity index its filter names
 * refused it. If the identity index is ever built after the one-state-per-row
 * index, that index refuses a racing copy of a state another attempt has just
 * inserted. Once that insert has committed, the second attempt finds the copy
 * and adds the summary log to it, so a refusal that survives the second
 * attempt is a second state for the row.
 *
 * @param {Collection} collection
 * @param {import('mongodb').AnyBulkWriteOperation[]} operations
 * @returns {Promise<WriteError | undefined>}
 */
const upsertWithOneRetry = async (collection, operations) => {
  const firstRefusal = await attemptUpserts(collection, operations)
  if (!firstRefusal) {
    return undefined
  }
  return attemptUpserts(collection, operations)
}

/**
 * Commits a whole submission's row states in two round trips: one `find` for
 * the one-state-per-row check, then one `bulkWrite` of content-addressed
 * upserts. A write the one-state-per-row index refuses costs a third, to run
 * the `bulkWrite` again. Round-trip cost is independent of the row count,
 * unlike the per-row upsert it replaces.
 *
 * The one-state-per-row index holds the rule whatever the check read.
 *
 * @param {Collection} collection
 * @returns {(ledgerId: WasteBalanceLedgerId, summaryLogRowStates: SummaryLogRowStateEntry[], summaryLogId: SummaryLogFileId) => Promise<void>}
 */
const performUpsertSummaryLogRowStates =
  (collection) => async (ledgerId, summaryLogRowStates, summaryLogId) => {
    if (summaryLogRowStates.length === 0) {
      return
    }

    const prepared = summaryLogRowStates.map((entry) =>
      prepareRowState(ledgerId, entry, summaryLogId)
    )
    await assertOneStatePerRow(collection, ledgerId, prepared, summaryLogId)

    const operations = prepared.map(({ candidate, contentHash }) =>
      buildUpsertOperation(candidate, contentHash, summaryLogId)
    )
    const refused = await upsertWithOneRetry(collection, operations)
    if (refused) {
      throw new SummaryLogRowStateConflictError(
        summaryLogId,
        prepared[refused.index].candidate
      )
    }
  }

const WASTE_RECORD_STATE_PROJECTION = {
  _id: 0,
  rowId: 1,
  wasteRecordType: 1,
  processingType: 1,
  data: 1,
  link: 1,
  classification: 1
}

/**
 * @param {import('mongodb').Document} doc
 * @returns {import('./port.js').WasteRecordState}
 */
const toWasteRecordState = ({
  rowId,
  wasteRecordType,
  processingType,
  data,
  link,
  classification
}) => ({
  rowId,
  wasteRecordType,
  processingType,
  data,
  ...(link && { link }),
  classification
})

/**
 * Projecting in the query rather than reading whole documents skips
 * `validateSummaryLogRowStateRead`: the write path validates, and the
 * projection returns only fields the schema guarantees. Measured at roughly
 * 40% of the credited tonnage report's read time over 423 summary logs.
 *
 * @param {Collection} collection
 * @param {import('mongodb').Filter<import('mongodb').Document>} query
 * @returns {Promise<import('./port.js').WasteRecordState[]>}
 */
const findWasteRecordStates = async (collection, query) => {
  const docs = await collection
    .find(query, { projection: WASTE_RECORD_STATE_PROJECTION })
    .sort({ _id: 1 })
    .toArray()
  return docs.map(toWasteRecordState)
}

/**
 * @param {Collection} collection
 * @returns {(ledgerId: WasteBalanceLedgerId, summaryLogId: SummaryLogFileId) => Promise<import('./port.js').WasteRecordState[]>}
 */
const performFindWasteRecordStatesForSummaryLog =
  (collection) => (ledgerId, summaryLogId) =>
    findWasteRecordStates(
      collection,
      buildSummaryLogFilter(ledgerId, summaryLogId)
    )

/**
 * Dates are not indexed: the query still examines every row of the summary
 * log, but only returns the period's.
 *
 * @param {PeriodFilter} filter
 */
const buildPeriodFilter = (filter) => {
  const { from, before } = monthPrefixBounds(filter)
  const { dateFields, undated } = filter
  return {
    $or: [
      ...dateFields.map((field) => ({
        [`data.${field}`]: { $gte: from, $lt: before }
      })),
      {
        wasteRecordType: undated.wasteRecordType,
        [`data.${undated.dateField}`]: null
      }
    ]
  }
}

/**
 * @param {Collection} collection
 * @returns {(ledgerId: WasteBalanceLedgerId, summaryLogId: SummaryLogFileId, filter: PeriodFilter) => Promise<import('./port.js').WasteRecordState[]>}
 */
const performFindWasteRecordStatesInPeriod =
  (collection) => (ledgerId, summaryLogId, filter) =>
    findWasteRecordStates(collection, {
      ...buildSummaryLogFilter(ledgerId, summaryLogId),
      ...buildPeriodFilter(filter)
    })

/**
 * Rides the multikey `summary_log_membership_by_id` index, as
 * `findWasteRecordStatesForSummaryLog` does — a file id is selective enough
 * that the organisation and registration are a residual filter, not a key
 * prefix.
 *
 * @param {Collection} collection
 * @returns {(organisationNumber: OrganisationNumber, registrationNumber: RegistrationNumber, fileId: SummaryLogFileId) => Promise<SummaryLogRowState[]>}
 */
const performFindRowStatesForSummaryLogFile =
  (collection) => async (organisationNumber, registrationNumber, fileId) => {
    const docs = await collection
      .find({ organisationNumber, registrationNumber, summaryLogIds: fileId })
      .sort({ _id: 1 })
      .toArray()
    return docs.map(toSummaryLogRowState)
  }

/**
 * Rides the `summary_log_row_state_identity_by_year` index on the ledger
 * identity, row ids and waste record type, with the summary log a residual
 * filter.
 *
 * @param {Collection} collection
 * @returns {import('./port.js').SummaryLogRowStatesRepository['findRowStatesInSummaryLog']}
 */
const performFindRowStatesInSummaryLog =
  (collection) =>
  async (ledgerId, summaryLogId, { wasteRecordType, rowIds }) => {
    const docs = await collection
      .find({
        ...pickLedgerId(ledgerId),
        rowId: { $in: rowIds },
        wasteRecordType,
        summaryLogIds: summaryLogId
      })
      .toArray()
    return docs.map(toSummaryLogRowState)
  }

/**
 * The saving is skipping `validateSummaryLogRowStateRead`: a projected document
 * has nothing to validate against the read schema.
 */
const SUBMITTED_ROW_STATE_PROJECTION = {
  _id: 0,
  organisationNumber: 1,
  registrationNumber: 1,
  accreditationNumber: 1,
  year: 1,
  wasteRecordType: 1,
  processingType: 1,
  data: 1
}

/**
 * @param {import('mongodb').Document} doc
 * @returns {import('./port.js').SubmittedRowState}
 */
const toSubmittedRowState = ({
  organisationNumber,
  registrationNumber,
  accreditationNumber,
  year,
  wasteRecordType,
  processingType,
  data
}) => ({
  organisationNumber,
  registrationNumber,
  accreditationNumber,
  year,
  wasteRecordType,
  processingType,
  data
})

/**
 * @param {Collection} collection
 * @returns {(summaryLogIds: SummaryLogFileId[]) => AsyncIterable<import('./port.js').SubmittedRowState>}
 */
const performStreamRowStatesForSummaryLogs = (collection) =>
  async function* (summaryLogIds) {
    if (summaryLogIds.length === 0) {
      return
    }
    yield* collection
      .find(
        { summaryLogIds: { $in: summaryLogIds } },
        { projection: SUBMITTED_ROW_STATE_PROJECTION }
      )
      .map(toSubmittedRowState)
  }

/**
 * Newest states first: a recently added or changed row is the likelier to be
 * the one a caller stopping early is looking for.
 *
 * @param {Collection} collection
 * @returns {import('./port.js').SummaryLogRowStatesRepository['streamRowDataInSummaryLog']}
 */
const performStreamRowDataInSummaryLog = (collection) =>
  async function* (ledgerId, summaryLogId, { wasteRecordType, dataFields }) {
    yield* collection
      .find(
        { ...buildSummaryLogFilter(ledgerId, summaryLogId), wasteRecordType },
        {
          projection: {
            _id: 0,
            rowId: 1,
            ...Object.fromEntries(
              dataFields.map((field) => [`data.${field}`, 1])
            )
          }
        }
      )
      .sort({ _id: -1 })
      .map(({ rowId, data }) => ({ rowId, data }))
  }

/**
 * Creates a MongoDB-backed summary-log row state repository.
 *
 * @param {Db} db
 * @returns {Promise<import('./port.js').SummaryLogRowStatesRepositoryFactory>}
 */
export const createMongoSummaryLogRowStatesRepository = async (db) => {
  const collection = await ensureSummaryLogRowStatesCollection(db)

  return () => ({
    upsertSummaryLogRowStates: performUpsertSummaryLogRowStates(collection),
    findWasteRecordStatesForSummaryLog:
      performFindWasteRecordStatesForSummaryLog(collection),
    findWasteRecordStatesInPeriod:
      performFindWasteRecordStatesInPeriod(collection),
    findRowStatesForSummaryLogFile:
      performFindRowStatesForSummaryLogFile(collection),
    findRowStatesInSummaryLog: performFindRowStatesInSummaryLog(collection),
    streamRowStatesForSummaryLogs:
      performStreamRowStatesForSummaryLogs(collection),
    streamRowDataInSummaryLog: performStreamRowDataInSummaryLog(collection)
  })
}
