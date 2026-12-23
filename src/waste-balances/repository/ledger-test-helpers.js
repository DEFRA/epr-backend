import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { DEFAULT_LEDGER_ID } from '#waste-records/test-support.js'

import {
  LEDGER_EVENT_KIND,
  POOL,
  WASTE_BALANCE_TRANSFER_KIND
} from './ledger-schema.js'

/** @import { WasteBalanceLedgerId } from './ledger-schema.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

const DEFAULT_CREATED_AT = new Date('2026-01-15T10:00:00.000Z')

/**
 * Build a waste balance ledger id. Defaults match `buildLedgerEvent`.
 *
 * @param {Partial<Record<'organisationNumber' | 'registrationNumber', string> & { accreditationNumber: string | null, year: Year }>} [overrides]
 * @returns {WasteBalanceLedgerId}
 */
export const buildLedgerId = (overrides = {}) =>
  /** @type {WasteBalanceLedgerId} */ ({ ...DEFAULT_LEDGER_ID, ...overrides })

/**
 * Build a valid ledger event (insert shape — no `id`).
 * Defaults to a summary-log-submitted event.
 * @param {object} [overrides]
 */
export const buildLedgerEvent = (overrides = {}) => ({
  ...DEFAULT_LEDGER_ID,
  number: 1,
  kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
  payload: {
    summaryLogId: toSummaryLogFileId('log-1'),
    creditTotal: 100
  },
  openingBalance: { amount: 0, availableAmount: 0 },
  closingBalance: { amount: 100, availableAmount: 100 },
  createdAt: DEFAULT_CREATED_AT,
  createdBy: { id: 'user-1', name: 'Test User' },
  ...overrides
})

/**
 * Build a summary-log-submitted event for the given summary log.
 * @param {string} summaryLogId
 * @param {object} [overrides]
 */
export const buildSubmissionEvent = (summaryLogId, overrides = {}) =>
  buildLedgerEvent({
    payload: {
      summaryLogId: toSummaryLogFileId(summaryLogId),
      creditTotal: 100
    },
    ...overrides
  })

/**
 * Build a PRN-created event.
 * @param {object} [overrides]
 */
export const buildPrnCreatedEvent = (overrides = {}) =>
  buildLedgerEvent({
    kind: LEDGER_EVENT_KIND.PRN_CREATED,
    payload: { prnId: 'prn-1', amount: 50 },
    openingBalance: { amount: 100, availableAmount: 100 },
    closingBalance: { amount: 100, availableAmount: 50 },
    ...overrides
  })

/**
 * Build a PRN-issued event.
 * @param {object} [overrides]
 */
export const buildPrnIssuedEvent = (overrides = {}) =>
  buildLedgerEvent({
    kind: LEDGER_EVENT_KIND.PRN_ISSUED,
    payload: { prnId: 'prn-1', amount: 50, prnNumber: 'ER2600001' },
    openingBalance: { amount: 100, availableAmount: 50 },
    closingBalance: { amount: 50, availableAmount: 50 },
    ...overrides
  })

/**
 * Build a PRN-creation-cancelled event.
 * @param {object} [overrides]
 */
export const buildPrnCreationCancelledEvent = (overrides = {}) =>
  buildLedgerEvent({
    kind: LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED,
    payload: { prnId: 'prn-1', amount: 50 },
    openingBalance: { amount: 100, availableAmount: 50 },
    closingBalance: { amount: 100, availableAmount: 100 },
    ...overrides
  })

/**
 * Build a PRN-cancelled-after-issue event.
 * @param {object} [overrides]
 */
export const buildPrnCancelledAfterIssueEvent = (overrides = {}) =>
  buildLedgerEvent({
    kind: LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE,
    payload: { prnId: 'prn-1', amount: 50 },
    openingBalance: { amount: 50, availableAmount: 50 },
    closingBalance: { amount: 100, availableAmount: 100 },
    ...overrides
  })

/**
 * Build a PRN-accepted event. The kind alone signals no balance delta;
 * payload carries the PRN's tonnage for downstream consumers.
 * @param {object} [overrides]
 */
export const buildPrnAcceptedEvent = (overrides = {}) =>
  buildLedgerEvent({
    kind: LEDGER_EVENT_KIND.PRN_ACCEPTED,
    payload: { prnId: 'prn-1', amount: 50 },
    openingBalance: { amount: 100, availableAmount: 50 },
    closingBalance: { amount: 100, availableAmount: 50 },
    ...overrides
  })

/**
 * Build a PRN-rejected event. The kind alone signals no balance delta;
 * payload carries the PRN's tonnage for downstream consumers.
 * @param {object} [overrides]
 */
export const buildPrnRejectedEvent = (overrides = {}) =>
  buildLedgerEvent({
    kind: LEDGER_EVENT_KIND.PRN_REJECTED,
    payload: { prnId: 'prn-1', amount: 50 },
    openingBalance: { amount: 100, availableAmount: 50 },
    closingBalance: { amount: 100, availableAmount: 50 },
    ...overrides
  })

/**
 * Build a waste-balance-transferred event moving a December part-tonne of 0.25
 * into the general pool.
 * @param {object} [overrides]
 */
export const buildWasteBalanceTransferredEvent = (overrides = {}) =>
  buildLedgerEvent({
    kind: LEDGER_EVENT_KIND.WASTE_BALANCE_TRANSFERRED,
    payload: {
      transferKind: WASTE_BALANCE_TRANSFER_KIND.DECEMBER_PART_TONNE,
      amount: 0.25,
      fromPool: POOL.DECEMBER,
      toPool: POOL.GENERAL
    },
    openingBalance: {
      amount: 500.35,
      availableAmount: 500.35,
      decemberAmount: 120.25,
      decemberAvailableAmount: 120.25
    },
    closingBalance: {
      amount: 500.35,
      availableAmount: 500.35,
      decemberAmount: 120,
      decemberAvailableAmount: 120
    },
    ...overrides
  })

/**
 * What every ledger contract test is given: the repository under test, and
 * the test's lagging stores, which hold its in-memory store.
 *
 * @typedef {object} LedgerContractContext
 * @property {import('./ledger-port.js').WasteBalanceLedgerRepositoryFactory} ledgerRepository
 * @property {{ settled: () => Promise<void> }} laggingStores
 */

/**
 * Appends the events a test sets up, and waits until they can be read.
 *
 * @param {import('./ledger-port.js').WasteBalanceLedgerRepository} repository
 * @param {{ settled: () => Promise<void> }} laggingStores
 * @param {import('./ledger-schema.js').LedgerEventInsert[]} events
 */
export const seedLedgerEvents = async (repository, laggingStores, events) => {
  const appended = await repository.appendEvents(events)
  await laggingStores.settled()
  return appended
}

/**
 * A ledger whose reads of a note's events reach a secondary that has applied
 * only the events up to `applied`, while every other read reaches one that has
 * applied them all. A read that waits for a later event gets it. The lagging
 * store has one secondary, so it cannot put a read of the note's events and
 * another read of its ledger on different secondaries.
 *
 * @param {import('./ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {number} applied
 * @returns {import('./ledger-port.js').WasteBalanceLedgerRepository}
 */
export const withNoteEventsLagging = (ledgerRepository, applied) => ({
  ...ledgerRepository,
  findEventsByPrnIdAfter: async (
    ledgerId,
    prnId,
    afterNumber,
    { minimumVersion = 0 } = {}
  ) => {
    const reached = Math.max(applied, minimumVersion)
    const { value } = await ledgerRepository.findEventsByPrnIdAfter(
      ledgerId,
      prnId,
      afterNumber
    )
    return {
      version: reached,
      value: value.filter(({ number }) => number <= reached)
    }
  }
})
