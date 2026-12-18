import {
  createLaggingStores,
  readSecondaryAtMinimumVersion
} from '#common/helpers/lagging-store.js'
import { LedgerSlotConflictError, LedgerSequenceError } from './ledger-port.js'
import {
  LEDGER_EVENT_KIND,
  isSameLedger,
  ledgerKey,
  pickLedgerId
} from './ledger-schema.js'
import { validateLedgerEventInsert } from './ledger-validation.js'

/**
 * In-memory adapter for the waste balance event ledger.
 *
 * Backed by a single array — fine for tests, fixtures, and contract
 * verification. Not durable, not concurrent-safe across processes.
 */

/** @import { LaggingStore, LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * @typedef {import('./ledger-schema.js').LedgerEvent} LedgerEvent
 */

/**
 * @typedef {import('./ledger-schema.js').LedgerEventInsert} LedgerEventInsert
 */

/**
 * @typedef {import('./ledger-schema.js').WasteBalanceLedgerId} WasteBalanceLedgerId
 */

/** @typedef {LaggingStore<LedgerEvent[]>} Storage */

/**
 * Migration PAE-1382: delete all events for a ledgerId.
 *
 * @param {Storage} storage
 * @param {WasteBalanceLedgerId} ledgerId
 * @returns {number}
 */
const doDeleteInLedger = (storage, ledgerId) =>
  storage.write((primary) => {
    const before = primary.length
    const remaining = primary.filter((event) => !isSameLedger(event, ledgerId))
    primary.length = 0
    primary.push(...remaining)
    return before - remaining.length
  })

/**
 * One entry per ledger partition with a submitted summary log, carrying the
 * `summaryLogId` of its highest-numbered submission.
 *
 * @param {Storage} storage
 * @returns {import('./ledger-port.js').LatestSubmittedSummaryLogPerLedger[]}
 */
const doFindLatestSubmittedSummaryLogPerLedger = (storage) => {
  /** @type {Map<string, LedgerEvent>} */
  const latestByPartition = new Map()

  for (const event of storage.secondary()) {
    if (event.kind !== LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED) {
      continue
    }

    const key = ledgerKey(event)
    const latest = latestByPartition.get(key)
    if (!latest || event.number > latest.number) {
      latestByPartition.set(key, event)
    }
  }

  return [...latestByPartition.values()].map((event) => ({
    ledgerId: pickLedgerId(event),
    summaryLogId: /** @type {*} */ (event.payload).summaryLogId
  }))
}

/**
 * The events of one ledger as the secondary holds them.
 *
 * @param {Storage} storage
 * @param {WasteBalanceLedgerId} ledgerId
 */
const eventsInLedger = (storage, ledgerId) =>
  storage.secondary().filter((event) => isSameLedger(event, ledgerId))

/**
 * @param {Storage} storage
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {number} [minimumVersion]
 * @returns {Promise<import('./ledger-port.js').LedgerHead | null>}
 */
const doFindLedgerHead = async (storage, ledgerId, minimumVersion) => {
  const head = await readSecondaryAtMinimumVersion(
    storage,
    () => {
      const matches = eventsInLedger(storage, ledgerId)
      const latest = matches.at(-1)

      if (!latest) {
        return null
      }

      return {
        version: latest.number,
        latest,
        latestSubmission:
          matches.findLast(
            ({ kind }) => kind === LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED
          ) ?? null
      }
    },
    minimumVersion
  )

  return structuredClone(head)
}

/**
 * @param {Storage} storage
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {string} prnId
 * @param {number} afterNumber
 * @param {number} minimumNumber
 * @returns {Promise<LedgerEvent[]>}
 */
const doFindEventsByPrnIdAfter = async (
  storage,
  ledgerId,
  prnId,
  afterNumber,
  minimumNumber
) => {
  const { matches } = await readSecondaryAtMinimumVersion(
    storage,
    () => {
      const ledgerEvents = eventsInLedger(storage, ledgerId)
      return {
        version: ledgerEvents.at(-1)?.number ?? 0,
        matches: ledgerEvents
          .filter(
            (event) =>
              /** @type {*} */ (event.payload).prnId === prnId &&
              event.number > afterNumber
          )
          .sort((a, b) => a.number - b.number)
      }
    },
    minimumNumber
  )

  return structuredClone(matches)
}

/**
 * Append a contiguous batch of events. Synchronous and validated up front, so
 * the whole batch applies or none of it does. The batch is checked against the
 * primary, as MongoDB's slot index checks it.
 *
 * @param {Storage} storage
 * @param {LedgerEventInsert[]} events
 * @returns {LedgerEvent[]}
 */
const doAppendEvents = (storage, events) => {
  if (events.length === 0) {
    return []
  }

  const first = events[0]
  const ledgerEvents = storage.primary.filter((existing) =>
    isSameLedger(existing, first)
  )
  const currentMax =
    ledgerEvents.length > 0
      ? /** @type {LedgerEvent} */ (ledgerEvents.at(-1)).number
      : 0

  const expectedStart = currentMax + 1

  if (first.number !== expectedStart) {
    if (ledgerEvents.some((e) => e.number === first.number)) {
      throw new LedgerSlotConflictError(first)
    }
    throw new LedgerSequenceError(first, expectedStart)
  }

  for (let i = 1; i < events.length; i++) {
    const expected = first.number + i
    if (events[i].number !== expected) {
      throw new LedgerSequenceError(events[i], expected)
    }
  }

  const validated = events.map(validateLedgerEventInsert)
  storage.write((primary) => primary.push(...validated))
  return structuredClone(validated)
}

/**
 * Create an in-memory ledger repository, whose reads lag every write as reads
 * from a MongoDB secondary do. `initialEvents` can be read straight away.
 *
 * @param {Array<LedgerEvent>} [initialEvents] - kept as the store's primary,
 *   which every write changes in place
 * @param {LaggingStores} [laggingStores] - the test's lagging stores, which it
 *   releases to let the reads catch up
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepositoryFactory}
 */
export const createInMemoryLedgerRepository = (
  initialEvents = [],
  laggingStores = createLaggingStores()
) => {
  /** @type {Storage} */
  const storage = laggingStores.createStore(initialEvents)

  return () => ({
    /**
     * @param {WasteBalanceLedgerId} ledgerId
     * @param {number} [minimumVersion]
     */
    findLedgerHead: async (ledgerId, minimumVersion) =>
      doFindLedgerHead(storage, ledgerId, minimumVersion),

    /**
     * @param {WasteBalanceLedgerId} ledgerId
     */
    findClosingBalance: async (ledgerId) =>
      structuredClone(
        eventsInLedger(storage, ledgerId).at(-1)?.closingBalance ?? null
      ),

    /**
     * @param {WasteBalanceLedgerId} ledgerId
     */
    findLatestSubmission: async (ledgerId) =>
      structuredClone(
        eventsInLedger(storage, ledgerId).findLast(
          ({ kind }) => kind === LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED
        ) ?? null
      ),

    /**
     * @param {WasteBalanceLedgerId[]} ledgerIds
     */
    findLatestInLedgers: async (ledgerIds) =>
      ledgerIds.flatMap((ledgerId) => {
        const latest = storage
          .secondary()
          .findLast((event) => isSameLedger(event, ledgerId))
        return latest ? [structuredClone(latest)] : []
      }),

    /**
     * @param {WasteBalanceLedgerId} ledgerId
     * @param {string} prnId
     * @param {number} afterNumber
     * @param {number} [minimumNumber]
     */
    findEventsByPrnIdAfter: async (
      ledgerId,
      prnId,
      afterNumber,
      minimumNumber = 0
    ) =>
      doFindEventsByPrnIdAfter(
        storage,
        ledgerId,
        prnId,
        afterNumber,
        minimumNumber
      ),

    /**
     * @param {WasteBalanceLedgerId} ledgerId
     */
    findAllInLedger: async (ledgerId) => {
      const matches = eventsInLedger(storage, ledgerId).sort(
        (a, b) => a.number - b.number
      )

      return structuredClone(matches)
    },

    findLatestSubmittedSummaryLogPerLedger: async () =>
      doFindLatestSubmittedSummaryLogPerLedger(storage),

    /**
     * @param {WasteBalanceLedgerId} ledgerId
     */
    deleteAllInLedger: async (ledgerId) => doDeleteInLedger(storage, ledgerId),

    appendEvents: async (events) => doAppendEvents(storage, events)
  })
}
