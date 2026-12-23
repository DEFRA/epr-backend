/**
 * @import {SummaryLogFileId} from '#summary-logs/domain/ids.js'
 */
import Boom from '@hapi/boom'

import { submitSummaryLog as decideSummaryLog } from '../domain/commands.js'
import { currentWasteBalance } from './current-waste-balance.js'
import { performUpdateViaLedger } from './update-via-ledger.js'

/**
 * Commits a summary-log-submitted event to a ledger, returning the appended
 * event(s).
 *
 * @typedef {(
 *   ledgerId: import('../repository/ledger-schema.js').WasteBalanceLedgerId,
 *   submission: import('../repository/ledger-schema.js').SummaryLogSubmittedPayload,
 *   createdBy: import('../repository/ledger-schema.js').LedgerUserSummary,
 *   createdAt?: Date
 * ) => Promise<import('../repository/ledger-port.js').LedgerEvent[]>} CommitSummaryLogSubmittedEvent
 */

/**
 * A balance read for update: the ledger state to decide against — `null` for a
 * ledger with no events — and the commit that appends the decision at the head
 * that state was folded from.
 *
 * `prnEventsAtHead` reads a note's events after a number from the same ledger,
 * and waits until the read has reached that head. A decision reads the note's
 * events through it, so it cannot rule on a note without an event the head
 * counts.
 *
 * `append` commits once: it is bound to the stream tip its fold observed, and
 * the attempt consumes it whether or not it succeeded. The captured head means
 * a second call would be refused by the slot index anyway, but as the conflict
 * a genuine competing writer produces — a 409 telling the client to retry, when
 * the fault is ours and retrying cannot fix it. Naming it as our bug is what
 * the guard is for. ADR-0036's detection over absorption, one layer up.
 *
 * `head` is the number of the last event the fold reached, 0 for a ledger
 * with no events. A caller holding the version a client based its request on
 * compares it here, against the read the commit is bound to.
 *
 * @typedef {Object} BalanceForUpdate
 * @property {import('../repository/ledger-schema.js').LedgerBalanceSnapshot | null} balance
 * @property {number} head
 * @property {(events: import('../domain/commands.js').BalanceEvent[]) => Promise<import('../repository/ledger-port.js').LedgerEvent[]>} append
 * @property {(note: { prnId: string, afterEventNumber: number }) => Promise<import('../repository/ledger-port.js').LedgerEvent[]>} prnEventsAtHead
 */

/**
 * The ledger command machinery, sharing one captured ledger repository: fold
 * the ledger into decidable state, append decided events, and hold a fold open
 * for a caller that decides in between. The service surface is assembled from
 * these.
 *
 * @param {import('../repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 */
const createLedgerCommands = (ledgerRepository) => {
  /**
   * Fold the ledger into the state a command decides against, plus the head the
   * decision is made at.
   *
   * @param {import('../repository/ledger-schema.js').WasteBalanceLedgerId} ledgerId
   * @param {import('../repository/ledger-port.js').LedgerReadOptions} [readOptions]
   * @returns {Promise<{ state: import('../domain/commands.js').LedgerState | null, head: number }>}
   */
  const fold = async (ledgerId, readOptions) => {
    const balance = await currentWasteBalance(
      ledgerRepository,
      ledgerId,
      readOptions
    )
    if (!balance) {
      return { state: null, head: 0 }
    }
    return {
      state: {
        balance: {
          amount: balance.amount,
          availableAmount: balance.availableAmount,
          // Carry the December portion only when the balance has one, so an
          // opening with no December stays absent through the next decision.
          ...(balance.decemberAmount !== undefined && {
            decemberAmount: balance.decemberAmount,
            decemberAvailableAmount: balance.decemberAvailableAmount
          })
        },
        creditTotal: balance.creditTotal,
        decemberCreditTotal: balance.decemberCreditTotal
      },
      head: balance.eventNumber
    }
  }

  /**
   * Append the decided balance events to the ledger as one batch, stamping
   * each with the ledger identity and its numbers, its slot, and provenance. `createdAt`
   * defaults to now for a live command; the historical backfill supplies the
   * original submission time so replayed history is dated when it happened.
   *
   * @param {import('../repository/ledger-schema.js').WasteBalanceLedgerId} ledgerId
   * @param {number} head
   * @param {import('../domain/commands.js').BalanceEvent[]} events
   * @param {import('../repository/ledger-schema.js').LedgerUserSummary} createdBy
   * @param {Date} [createdAt]
   * @returns {Promise<import('../repository/ledger-port.js').LedgerEvent[]>}
   */
  const append = (
    ledgerId,
    head,
    events,
    createdBy,
    createdAt = new Date()
  ) => {
    return ledgerRepository.appendEvents(
      events.map((event, index) => ({
        ...ledgerId,
        number: head + index + 1,
        kind: event.kind,
        payload: event.payload,
        openingBalance: event.openingBalance,
        closingBalance: event.closingBalance,
        createdAt,
        createdBy
      }))
    )
  }

  /**
   * Read the balance for update: fold the ledger, and hand back both the state
   * to decide against and the only writer permitted to commit at the point that
   * read happened. `SELECT ... FOR UPDATE`, over an append-only stream.
   *
   * The caller deciding in between is what separates this from
   * `commitSummaryLogSubmittedEvent`, which folds and appends in one go and so
   * has no gap to pin. The slot index alone only settles writers contending for
   * the same slot; a writer that folds after a competitor's append sees the
   * moved head, takes the next free slot, and commits a second time with every
   * guard satisfied. So every ledger read the decision makes must have reached
   * the head those events follow. Each read can go to a different secondary, so
   * being made after this call does not show that it has, and a read made
   * through the result waits for the head.
   *
   * `balance` is `null` for a ledger with no events, handed back like any other
   * state: whether that is a client error or corruption depends on the
   * transition, which the ledger does not know.
   *
   * A caller holding the version a client based its request on passes it as
   * `minimumVersion`, so a lagging secondary cannot make the head look older.
   *
   * @param {import('../repository/ledger-schema.js').WasteBalanceLedgerId} ledgerId
   * @param {import('../repository/ledger-schema.js').LedgerUserSummary} createdBy
   * @param {import('../repository/ledger-port.js').LedgerReadOptions} [readOptions]
   * @returns {Promise<BalanceForUpdate>}
   */
  const readBalanceForUpdate = async (ledgerId, createdBy, readOptions) => {
    const { state, head } = await fold(ledgerId, readOptions)
    let appendAttempted = false

    return {
      balance: state ? state.balance : null,
      head,
      append: async (events) => {
        if (appendAttempted) {
          throw Boom.badImplementation(
            'A balance read for update commits once; committing twice off one read is a caller error, not the slot conflict a competing writer produces'
          )
        }
        appendAttempted = true
        return append(ledgerId, head, events, createdBy)
      },
      prnEventsAtHead: async ({ prnId, afterEventNumber }) =>
        (
          await ledgerRepository.findEventsByPrnIdAfter(
            ledgerId,
            prnId,
            afterEventNumber,
            { minimumVersion: head }
          )
        ).value
    }
  }

  return { fold, append, readBalanceForUpdate }
}

/**
 * The single application boundary over the waste balance ledger. Each command
 * folds the ledger once, runs the pure command core against that state, and
 * appends the returned event(s) at the next slot over the event store. The slot
 * index is the optimistic-concurrency guard: a head that moved after the fold
 * leaves the next slot occupied, so the append rejects with a
 * `LedgerSlotConflictError` and the conflict surfaces to the caller — no
 * in-process retry (ADR-0036). Where each command makes its decision settles
 * the rest, as `readBalanceForUpdate` describes.
 *
 * @param {import('../repository/ledger-port.js').WasteBalanceLedgerRepository} ledgerRepository
 * @param {import('#system-logs/index.js').SystemLogsRepository} [systemLogsRepository]
 *   Sink for the balance-update audit trail. Omitted outside the summary-log
 *   write path, where the audit is not emitted.
 */
export const createWasteBalanceService = (
  ledgerRepository,
  systemLogsRepository
) => {
  const { fold, append, readBalanceForUpdate } =
    createLedgerCommands(ledgerRepository)

  /**
   * Commit a summary-log-submitted event to the ledger.
   *
   * @type {CommitSummaryLogSubmittedEvent}
   */
  const commitSummaryLogSubmittedEvent = async (
    ledgerId,
    submission,
    createdBy,
    createdAt
  ) => {
    const { state, head } = await fold(ledgerId)
    return append(
      ledgerId,
      head,
      decideSummaryLog(state, submission),
      createdBy,
      createdAt
    )
  }

  return {
    /**
     * The current balance folded from the ledger, or `null` when the ledger
     * has no events yet. This is the read side of the same fold the commands
     * decide against.
     *
     * @param {import('../repository/ledger-schema.js').WasteBalanceLedgerId} ledgerId
     * @returns {Promise<import('../domain/model.js').WasteBalance | null>}
     */
    currentBalance: (ledgerId) =>
      currentWasteBalance(ledgerRepository, ledgerId),

    commitSummaryLogSubmittedEvent,

    /**
     * Credit an accredited ledger with a submitted summary log's totals, then
     * audit the balance it leaves.
     *
     * @param {Object} submission
     * @param {import('#waste-balances/repository/ledger-schema.js').WasteBalanceLedgerId} submission.ledgerId
     * @param {SummaryLogFileId} submission.summaryLogId
     * @param {import('#waste-balances/repository/ledger-schema.js').SummaryLogSubmittedTotals} submission.totals
     * @param {import('#summary-logs/domain/worker/port.js').SubmitUser} submission.user
     * @returns {Promise<void>}
     */
    submitSummaryLog: (submission) =>
      performUpdateViaLedger({
        ...submission,
        commitSummaryLogSubmittedEvent,
        dependencies: { systemLogsRepository }
      }),

    readBalanceForUpdate,

    /**
     * The PRNs named by the ledger's events past a number, at the version the
     * read reached. Every PRN with an event up to that version is named.
     *
     * @param {import('../repository/ledger-schema.js').WasteBalanceLedgerId} ledgerId
     * @param {number} afterEventNumber
     * @returns {Promise<import('../repository/ledger-port.js').AtVersion<string[]>>}
     */
    prnIdsInLedgerAfter: (ledgerId, afterEventNumber) =>
      ledgerRepository.findPrnIdsInLedgerAfter(ledgerId, afterEventNumber),

    /**
     * The PRN's ledger events after a watermark: the catch-up events a read
     * folds onto a fetched PRN to bring it current. This is a ledger
     * read that happens to be about a PRN, so it names its ledger in full and
     * the `prnId` selects within it. With a `minimumVersion`, the read waits
     * until the ledger reaches it.
     *
     * @param {import('../repository/ledger-schema.js').WasteBalanceLedgerId & { accreditationNumber: import('#domain/organisations/numbers.js').AccreditationNumber, prnId: string, afterEventNumber: number, minimumVersion?: number }} params
     * @returns {Promise<import('../repository/ledger-port.js').LedgerEvent[]>}
     */
    prnCatchupEvents: async ({
      organisationNumber,
      registrationNumber,
      accreditationNumber,
      year,
      prnId,
      afterEventNumber,
      minimumVersion
    }) =>
      (
        await ledgerRepository.findEventsByPrnIdAfter(
          { organisationNumber, registrationNumber, accreditationNumber, year },
          prnId,
          afterEventNumber,
          { minimumVersion }
        )
      ).value
  }
}
