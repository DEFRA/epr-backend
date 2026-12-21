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
import { WASTE_BALANCE_EVENTS_COLLECTION_NAME } from './ledger-collection.js'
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
 * The version a read of one ledger reached: the number of the highest-numbered
 * event it saw, or 0 when it saw none.
 *
 * @param {{ number?: number } | undefined} highest - the event as stored
 */
const versionReached = (highest) => highest?.number ?? 0

/**
 * @param {Collection} collection
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findLatestInLedgers']}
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

  return docs.map((doc) => {
    const value = toLedgerEvent(doc)
    return {
      ledgerId: pickLedgerId(value),
      version: versionReached(value),
      value
    }
  })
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
 * @returns {Promise<{ version: number, latest: object | null, submissions: object[] }>}
 */
const readLedgerHead = async (collection, ledgerId) => {
  const [read] = await collection
    .aggregate([
      ...headOfLedger(ledgerId),
      { $project: { _id: 0, latest: '$$ROOT' } },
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

  return {
    version: versionReached(read?.latest),
    latest: read?.latest ?? null,
    submissions: read?.submissions ?? []
  }
}

/**
 * @param {Collection} collection
 * @param {ConsistencyBudget} consistencyBudget
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findLedgerHead']}
 */
const performFindLedgerHead =
  (collection, consistencyBudget) =>
  async (ledgerId, { minimumVersion = 0 } = {}) => {
    const {
      version,
      latest,
      submissions: [latestSubmission]
    } = await readAtMinimumVersion(
      () => readLedgerHead(collection, ledgerId),
      minimumVersion,
      consistencyBudget
    )

    return {
      version,
      value: latest && {
        latest: toLedgerEvent(latest),
        latestSubmission: latestSubmission
          ? toLedgerEvent(latestSubmission)
          : null
      }
    }
  }

/**
 * @param {Collection} collection
 * @param {ConsistencyBudget} consistencyBudget
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findClosingBalance']}
 */
const performFindClosingBalance =
  (collection, consistencyBudget) =>
  async (ledgerId, { minimumVersion = 0 } = {}) => {
    const { version, latest } = await readAtMinimumVersion(
      async () => {
        const [head] = await collection
          .aggregate(headOfLedger(ledgerId))
          .toArray()
        return { version: versionReached(head), latest: head }
      },
      minimumVersion,
      consistencyBudget
    )

    return {
      version,
      value: latest ? toLedgerEvent(latest).closingBalance : null
    }
  }

/**
 * @param {Collection} collection
 * @param {ConsistencyBudget} consistencyBudget
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findLatestSubmission']}
 */
const performFindLatestSubmission =
  (collection, consistencyBudget) =>
  async (ledgerId, { minimumVersion = 0 } = {}) => {
    const {
      version,
      submissions: [latestSubmission]
    } = await readAtMinimumVersion(
      () => readLedgerHead(collection, ledgerId),
      minimumVersion,
      consistencyBudget
    )

    return {
      version,
      value: latestSubmission ? toLedgerEvent(latestSubmission) : null
    }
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
      { $project: { _id: 0, number: 1 } },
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

  return { version: versionReached(read), docs: read?.docs ?? [] }
}

/**
 * @param {Collection} collection
 * @param {ConsistencyBudget} consistencyBudget
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findEventsByPrnIdAfter']}
 */
const performFindEventsByPrnIdAfter =
  (collection, consistencyBudget) =>
  async (ledgerId, prnId, afterNumber, { minimumVersion = 0 } = {}) => {
    const { version, docs } = await readAtMinimumVersion(
      () => readPrnEvents(collection, ledgerId, prnId, afterNumber),
      minimumVersion,
      consistencyBudget
    )

    return { version, value: docs.map(toLedgerEvent) }
  }

/**
 * How many watermarks one query names, which keeps the command well under
 * MongoDB's 16 MB limit on a command's size.
 */
const PRN_WATERMARKS_PER_QUERY = 1000

/**
 * Asks, for each watermark, whether its note has an event in its own ledger
 * past the watermark. The watermarks are the query's documents, taken as
 * literal values, and each one looks up only the first event that answers it.
 * The lookup is backed by the `prn_watermark_catchup_by_year` index.
 *
 * @param {Collection} collection
 * @param {import('./ledger-port.js').PrnWatermark[]} watermarks
 */
const prnIdsWithEventsAfter = (collection, watermarks) => [
  { $documents: { $literal: watermarks } },
  {
    $lookup: {
      from: collection.collectionName,
      let: {
        registrationNumber: '$registrationNumber',
        accreditationNumber: '$accreditationNumber',
        year: '$year',
        prnId: '$prnId',
        afterNumber: '$afterNumber'
      },
      pipeline: [
        {
          $match: {
            $expr: {
              $and: [
                { $eq: ['$registrationNumber', '$$registrationNumber'] },
                { $eq: ['$accreditationNumber', '$$accreditationNumber'] },
                { $eq: ['$year', '$$year'] },
                { $eq: ['$payload.prnId', '$$prnId'] },
                { $gt: ['$number', '$$afterNumber'] }
              ]
            }
          }
        },
        { $limit: 1 },
        { $project: { _id: 1 } }
      ],
      as: 'unapplied'
    }
  },
  { $match: { 'unapplied.0': { $exists: true } } },
  { $project: { _id: 0, prnId: 1 } }
]

/**
 * @param {Db} db
 * @param {Collection} collection
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findPrnIdsWithEventsAfter']}
 */
const performFindPrnIdsWithEventsAfter =
  (db, collection) => async (watermarks) => {
    const prnIds = []
    for (
      let start = 0;
      start < watermarks.length;
      start += PRN_WATERMARKS_PER_QUERY
    ) {
      const docs = await db
        .aggregate(
          prnIdsWithEventsAfter(
            collection,
            watermarks.slice(start, start + PRN_WATERMARKS_PER_QUERY)
          ),
          { batchSize: PRN_WATERMARKS_PER_QUERY }
        )
        .toArray()
      const found =
        /** @type {Pick<import('./ledger-port.js').PrnWatermark, 'prnId'>[]} */ (
          docs
        )
      prnIds.push(...found.map(({ prnId }) => prnId))
    }
    return prnIds
  }

/**
 * @param {Collection} collection
 * @param {ConsistencyBudget} consistencyBudget
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository['findAllInLedger']}
 */
const performFindAllInLedger =
  (collection, consistencyBudget) =>
  async (ledgerId, { minimumVersion = 0 } = {}) => {
    const { version, events } = await readAtMinimumVersion(
      async () => {
        const docs = await collection
          .find(ledgerFilter(ledgerId))
          .sort({ number: 1 })
          .toArray()
        const ledgerEvents = docs.map(toLedgerEvent)
        return {
          version: versionReached(ledgerEvents.at(-1)),
          events: ledgerEvents
        }
      },
      minimumVersion,
      consistencyBudget
    )

    return { version, value: events }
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
    findClosingBalance: performFindClosingBalance(
      collection,
      consistencyBudget
    ),
    findLatestSubmission: performFindLatestSubmission(
      collection,
      consistencyBudget
    ),
    findLatestInLedgers: performFindLatestInLedgers(collection),
    findEventsByPrnIdAfter: performFindEventsByPrnIdAfter(
      collection,
      consistencyBudget
    ),
    findAllInLedger: performFindAllInLedger(collection, consistencyBudget),
    findPrnIdsWithEventsAfter: performFindPrnIdsWithEventsAfter(db, collection),
    findLatestSubmittedSummaryLogPerLedger:
      performFindLatestSubmittedSummaryLogPerLedger(collection),
    deleteAllInLedger: performDeleteInLedger(collection),
    appendEvents: performAppendEvents(collection)
  })
}
