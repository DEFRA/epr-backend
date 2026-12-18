/** @import { Collection, Db } from 'mongodb' */
/** @import { ConsistencyBudget } from '#common/helpers/polling/read-at-minimum-version.js' */

/**
 * @typedef {import('./ledger-schema.js').LedgerEventInsert} LedgerEventInsert
 */

/**
 * @typedef {import('./ledger-schema.js').LedgerEvent} LedgerEvent
 */

/**
 * @typedef {import('./ledger-schema.js').WasteBalanceLedgerId} WasteBalanceLedgerId
 */

/**
 * @typedef {import('./ledger-port.js').LatestSubmittedSummaryLogPerLedger} LatestSubmittedSummaryLogPerLedger
 */

import { dropIndexIfPresent } from '#common/helpers/drop-index-if-present.js'
import { readAtMinimumVersion } from '#common/helpers/polling/read-at-minimum-version.js'
import { LedgerSlotConflictError, LedgerSequenceError } from './ledger-port.js'
import {
  LEDGER_EVENT_KIND,
  LEDGER_ID_GROUP_KEY,
  pickLedgerId
} from './ledger-schema.js'
import {
  validateLedgerEventInsert,
  validateLedgerEventRead
} from './ledger-validation.js'

export const WASTE_BALANCE_EVENTS_COLLECTION_NAME = 'waste-balance-events'

const MONGODB_DUPLICATE_KEY_ERROR_CODE = 11000

const INDEX_NAME_SLOT = 'ledger_slot_by_year'

const RETIRED_INDEX_NAMES = [
  'partition_number',
  'partition_kind_latest',
  'prn_watermark_catchup',
  'ledger_slot_by_number',
  'ledger_kind_latest_by_number',
  'prn_watermark_catchup_by_number'
]

/**
 * Ensures the ledger collection exists with the indexes required by the
 * event-sourced ledger design. The year-keyed indexes are built before the
 * ones they replace are dropped, so a slot is never unguarded.
 *
 * Safe to call multiple times — MongoDB `createIndex` is idempotent for
 * matching specifications.
 *
 * @param {Db} db
 * @returns {Promise<Collection>}
 */
export async function ensureLedgerCollection(db) {
  const collection = db.collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME)

  await collection.createIndex(
    { registrationNumber: 1, accreditationNumber: 1, year: 1, number: 1 },
    { name: INDEX_NAME_SLOT, unique: true }
  )

  await collection.createIndex(
    {
      registrationNumber: 1,
      accreditationNumber: 1,
      year: 1,
      kind: 1,
      number: -1
    },
    { name: 'ledger_kind_latest_by_year' }
  )

  await collection.createIndex(
    {
      registrationNumber: 1,
      accreditationNumber: 1,
      year: 1,
      'payload.prnId': 1,
      number: 1
    },
    { name: 'prn_watermark_catchup_by_year' }
  )

  await collection.createIndex(
    { kind: 1, number: -1 },
    { name: 'kind_number_report' }
  )

  await Promise.all(
    RETIRED_INDEX_NAMES.map((name) => dropIndexIfPresent(collection, name))
  )

  return collection
}

const toLedgerEvent = (doc) => validateLedgerEventRead(doc)

/**
 * Classify a MongoDB E11000 duplicate key error raised by an append.
 *
 * The slot index is the only unique index on this collection — the
 * others are non-unique, and driver-generated `_id`s do not collide — so a
 * duplicate key can only mean a competing writer took the slot.
 *
 * @param {unknown} error
 * @param {LedgerEventInsert} event
 */
const classifyDuplicateKeyError = (error, event) => {
  if (!findDuplicateKeyWriteError(error)) {
    return undefined
  }

  return new LedgerSlotConflictError(event)
}

/**
 * @param {unknown} candidate
 * @returns {candidate is { code: number }}
 */
const isDuplicateKeyWriteError = (candidate) =>
  typeof candidate === 'object' &&
  candidate !== null &&
  'code' in candidate &&
  candidate.code === MONGODB_DUPLICATE_KEY_ERROR_CODE

/**
 * `insertMany` reports a failed write as a `writeErrors` entry on the
 * enclosing `MongoBulkWriteError`. An entry is where a write records its own
 * outcome, so a duplicate key is looked up there rather than on the aggregate.
 *
 * @param {unknown} error
 */
const findDuplicateKeyWriteError = (error) => {
  if (
    typeof error === 'object' &&
    error !== null &&
    'writeErrors' in error &&
    Array.isArray(error.writeErrors)
  ) {
    return error.writeErrors.find(isDuplicateKeyWriteError)
  }

  return undefined
}

/**
 * The filter selecting exactly the events of one ledger. Every per-ledger read
 * builds its filter from this, so no such read can name a ledger by less than
 * its whole id.
 *
 * @param {WasteBalanceLedgerId} ledgerId
 */
const ledgerFilter = pickLedgerId

/**
 * @param {Collection} collection
 * @returns {(ledgerIds: WasteBalanceLedgerId[]) => Promise<LedgerEvent[]>}
 */
const performFindLatestInLedgers = (collection) => async (ledgerIds) => {
  // $or rejects an empty array
  if (ledgerIds.length === 0) {
    return []
  }

  const docs = await collection
    .aggregate([
      { $match: { $or: ledgerIds.map(ledgerFilter) } },
      { $sort: { number: -1 } },
      {
        $group: {
          _id: LEDGER_ID_GROUP_KEY,
          latest: { $first: '$$ROOT' }
        }
      },
      { $replaceRoot: { newRoot: '$latest' } }
    ])
    .toArray()

  return docs.map(toLedgerEvent)
}

/**
 * The stages that read a ledger's highest-numbered event, for a query that goes
 * on to look up other events of the same ledger.
 *
 * The head has to be read first. One query stays on one secondary, but it can
 * yield and carry on over newer data, so events read before the head could miss
 * one that the head counts. Events read after it hold every event up to it,
 * because slots are filled in order.
 *
 * @param {WasteBalanceLedgerId} ledgerId
 */
const headOfLedger = (ledgerId) => [
  { $match: ledgerFilter(ledgerId) },
  { $sort: { number: -1 } },
  { $limit: 1 }
]

/**
 * The ledger's head as stored, with the latest submission at or before it.
 *
 * @param {Collection} collection
 * @param {WasteBalanceLedgerId} ledgerId
 * @returns {Promise<{ version: number, latest: object, submissions: object[] } | null>}
 */
const readLedgerHead = async (collection, ledgerId) => {
  const [read] = await collection
    .aggregate([
      ...headOfLedger(ledgerId),
      { $project: { _id: 0, version: '$number', latest: '$$ROOT' } },
      {
        $lookup: {
          from: collection.collectionName,
          let: { head: '$latest.number' },
          pipeline: [
            {
              $match: {
                ...ledgerFilter(ledgerId),
                kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
                $expr: { $lte: ['$number', '$$head'] }
              }
            },
            { $sort: { number: -1 } },
            { $limit: 1 }
          ],
          as: 'submissions'
        }
      }
    ])
    .toArray()

  return /** @type {{ version: number, latest: object, submissions: object[] } | null} */ (
    read ?? null
  )
}

/**
 * @param {Collection} collection
 * @param {ConsistencyBudget} consistencyBudget
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findLedgerHead']}
 */
const performFindLedgerHead =
  (collection, consistencyBudget) => async (ledgerId, minimumVersion) => {
    const read = await readAtMinimumVersion(
      () => readLedgerHead(collection, ledgerId),
      minimumVersion,
      consistencyBudget
    )

    if (!read) {
      return null
    }

    const [latestSubmission] = read.submissions
    return {
      version: read.version,
      latest: toLedgerEvent(read.latest),
      latestSubmission: latestSubmission
        ? toLedgerEvent(latestSubmission)
        : null
    }
  }

/**
 * @param {Collection} collection
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findClosingBalance']}
 */
const performFindClosingBalance = (collection) => async (ledgerId) => {
  const [latest] = await collection.aggregate(headOfLedger(ledgerId)).toArray()
  return latest ? toLedgerEvent(latest).closingBalance : null
}

/**
 * @param {Collection} collection
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findLatestSubmission']}
 */
const performFindLatestSubmission = (collection) => async (ledgerId) => {
  const [latestSubmission] =
    (await readLedgerHead(collection, ledgerId))?.submissions ?? []
  return latestSubmission ? toLedgerEvent(latestSubmission) : null
}

/**
 * A note's events, with the head of the ledger they were read from as the
 * `version` the read reached.
 *
 * @param {Collection} collection
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {string} prnId
 * @param {number} afterNumber
 * @returns {Promise<{ version: number, docs: object[] }>}
 */
const readPrnEvents = async (collection, ledgerId, prnId, afterNumber) => {
  const [read] = await collection
    .aggregate([
      ...headOfLedger(ledgerId),
      { $project: { _id: 0, version: '$number' } },
      {
        $lookup: {
          from: collection.collectionName,
          pipeline: [
            {
              $match: {
                ...ledgerFilter(ledgerId),
                'payload.prnId': prnId,
                number: { $gt: afterNumber }
              }
            },
            { $sort: { number: 1 } }
          ],
          as: 'docs'
        }
      }
    ])
    .toArray()

  return /** @type {{ version: number, docs: object[] }} */ (
    read ?? { version: 0, docs: [] }
  )
}

/**
 * @param {Collection} collection
 * @param {ConsistencyBudget} consistencyBudget
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findEventsByPrnIdAfter']}
 */
const performFindEventsByPrnIdAfter =
  (collection, consistencyBudget) =>
  async (ledgerId, prnId, afterNumber, minimumNumber = 0) => {
    const { docs } = await readAtMinimumVersion(
      () => readPrnEvents(collection, ledgerId, prnId, afterNumber),
      minimumNumber,
      consistencyBudget
    )

    return docs.map(toLedgerEvent)
  }

/**
 * @param {Collection} collection
 * @returns {(ledgerId: WasteBalanceLedgerId) => Promise<LedgerEvent[]>}
 */
const performFindAllInLedger = (collection) => async (ledgerId) => {
  const docs = await collection
    .find(ledgerFilter(ledgerId))
    .sort({ number: 1 })
    .toArray()

  return docs.map(toLedgerEvent)
}

/**
 * One entry per ledger partition with a submitted summary log, carrying the
 * latest submission's `summaryLogId`. Sorting descending before the group lets
 * `$first` name the highest-numbered submission per partition.
 *
 * @param {Collection} collection
 * @returns {() => Promise<LatestSubmittedSummaryLogPerLedger[]>}
 */
const performFindLatestSubmittedSummaryLogPerLedger =
  (collection) => async () => {
    const results = await collection
      .aggregate([
        {
          $match: {
            kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED
          }
        },
        { $sort: { number: -1 } },
        {
          $group: {
            _id: LEDGER_ID_GROUP_KEY,
            summaryLogId: { $first: '$payload.summaryLogId' }
          }
        },
        { $project: { _id: 0, ledgerId: '$_id', summaryLogId: 1 } }
      ])
      .toArray()

    return /** @type {LatestSubmittedSummaryLogPerLedger[]} */ (results)
  }

/**
 * @migration PAE-1382 — delete all events for a ledgerId.
 * @param {Collection} collection
 * @returns {(ledgerId: WasteBalanceLedgerId) => Promise<number>}
 */
const performDeleteInLedger = (collection) => async (ledgerId) => {
  const result = await collection.deleteMany(ledgerFilter(ledgerId))
  return result.deletedCount
}

/**
 * Append a contiguous batch of events. Validates sequence: events must be
 * numbered sequentially, and the first event's number must be currentMax + 1
 * (or 1 if empty ledger). A starting slot occupied by a competing writer
 * surfaces as a `LedgerSlotConflictError`, whether detected on the pre-check
 * or on the insert itself.
 *
 * Not a transaction: the ordered insert commits each event as it goes and is
 * not rolled back, so a later slot conflict leaves earlier events of the same
 * batch committed.
 * @param {Collection} collection
 * @returns {(events: import('./ledger-schema.js').LedgerEventInsert[]) => Promise<import('./ledger-schema.js').LedgerEvent[]>}
 */
const performAppendEvents = (collection) => async (events) => {
  if (events.length === 0) {
    return []
  }

  const validated = events.map(validateLedgerEventInsert)

  const first = validated[0]

  const latest = await collection.findOne(ledgerFilter(first), {
    sort: { number: -1 },
    projection: { number: 1 }
  })

  const expectedStart = (latest?.number ?? 0) + 1

  if (first.number !== expectedStart) {
    if (first.number <= (latest?.number ?? 0)) {
      throw new LedgerSlotConflictError(first)
    }
    throw new LedgerSequenceError(first, expectedStart)
  }

  for (let i = 1; i < validated.length; i++) {
    const expected = first.number + i
    if (validated[i].number !== expected) {
      throw new LedgerSequenceError(validated[i], expected)
    }
  }

  try {
    const result = await collection.insertMany(validated)
    return validated.map((event, i) =>
      toLedgerEvent({ _id: result.insertedIds[i], ...event })
    )
  } catch (error) {
    const classified = classifyDuplicateKeyError(error, first)
    if (classified) {
      throw classified
    }
    throw error
  }
}

/**
 * Creates a MongoDB-backed ledger repository.
 *
 * @param {Db} db
 * @param {ConsistencyBudget} [consistencyBudget] - how long a read waits for
 *   an event to reach the secondary
 * @returns {Promise<import('./ledger-port.js').WasteBalanceLedgerRepositoryFactory>}
 */
export const createMongoLedgerRepository = async (
  db,
  consistencyBudget = {}
) => {
  const collection = await ensureLedgerCollection(db)

  return () => ({
    findLedgerHead: performFindLedgerHead(collection, consistencyBudget),
    findClosingBalance: performFindClosingBalance(collection),
    findLatestSubmission: performFindLatestSubmission(collection),
    findLatestInLedgers: performFindLatestInLedgers(collection),
    findEventsByPrnIdAfter: performFindEventsByPrnIdAfter(
      collection,
      consistencyBudget
    ),
    findAllInLedger: performFindAllInLedger(collection),
    findLatestSubmittedSummaryLogPerLedger:
      performFindLatestSubmittedSummaryLogPerLedger(collection),
    deleteAllInLedger: performDeleteInLedger(collection),
    appendEvents: performAppendEvents(collection)
  })
}
