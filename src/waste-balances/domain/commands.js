import { equals } from '#common/helpers/decimal-utils.js'

import {
  LEDGER_EVENT_KIND,
  POOL,
  WASTE_BALANCE_TRANSFER_KIND,
  ZERO_BALANCE
} from '../repository/ledger-schema.js'
import {
  closingForSummaryLogSubmitted,
  closingForPrn,
  closingForWasteBalanceTransfer
} from './ledger-closing-balance.js'
import {
  EXCEEDED_BALANCE,
  amountForPool,
  availableForPool,
  balanceExceededBy,
  decemberPartTonneOf
} from './pool-balances.js'

/**
 * The ledger state a command decides against: the resolved balance and the
 * running summary-log credit total — the whole ledger reduced to what a command
 * needs, with identity and head left off. `null` when the ledger has no events
 * yet.
 *
 * @typedef {Object} LedgerState
 * @property {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} balance
 * @property {number} creditTotal - The latest summary-log credit total, the base
 *   the next submission's delta is measured against.
 * @property {number} decemberCreditTotal - The latest summary-log December credit
 *   total, the base the next submission's December delta is measured against.
 */

/**
 * The balance-affecting outcome a command decides: the content of an event to
 * commit, without identity, position, or provenance. The caller stamps those and
 * appends it to the ledger.
 *
 * @typedef {Object} BalanceEvent
 * @property {import('../repository/ledger-schema.js').LedgerEventKind} kind
 * @property {import('../repository/ledger-schema.js').SummaryLogSubmittedPayload | import('../repository/ledger-schema.js').PrnPayload | import('../repository/ledger-schema.js').PrnIssuedPayload | import('../repository/ledger-schema.js').PrnAcceptedPayload | import('../repository/ledger-schema.js').WasteBalanceTransferredPayload} payload
 * @property {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} openingBalance
 * @property {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} closingBalance
 */

/**
 * A PRN command's outcome as data, not control flow: either the balance events
 * to commit, or a reason the command cannot proceed. The deciders never throw —
 * the application layer turns a rejection into the contextual error its callers
 * expect (`reason` plus the ledger identity it holds). A rejection carries the
 * figures it was decided on, so the refusal can be logged with them.
 *
 * @typedef {{ status: 'committed', events: BalanceEvent[] }
 *   | { status: 'rejected', reason: PrnBalanceRejection, balanceCheck: PrnBalanceCheck }} PrnDecision
 */

/**
 * @typedef {import('./pool-balances.js').BalanceCheck & {
 *   pool?: import('../repository/ledger-schema.js').Pool
 * }} PrnBalanceCheck
 */

/**
 * @typedef {typeof PRN_COMMAND_REJECTION[keyof typeof PRN_COMMAND_REJECTION]} PrnCommandRejection
 */

/**
 * @typedef {Exclude<PrnCommandRejection, typeof PRN_COMMAND_REJECTION.NO_LEDGER>} PrnBalanceRejection
 */

export const PRN_COMMAND_STATUS = Object.freeze({
  COMMITTED: 'committed',
  REJECTED: 'rejected'
})

/**
 * Why a PRN command did not commit. `NO_LEDGER` is raised by the service shell
 * when the ledger has no events to decide against; the sufficiency reasons
 * are raised by the deciders below.
 */
export const PRN_COMMAND_REJECTION = Object.freeze({
  NO_LEDGER: 'no-ledger',
  INSUFFICIENT_AVAILABLE_BALANCE: 'insufficient-available-balance',
  INSUFFICIENT_COMBINED_AVAILABLE_BALANCE:
    'insufficient-combined-available-balance',
  INSUFFICIENT_TOTAL_BALANCE: 'insufficient-total-balance',
  INSUFFICIENT_COMBINED_TOTAL_BALANCE: 'insufficient-combined-total-balance'
})

const RAISE_REJECTION = Object.freeze({
  [EXCEEDED_BALANCE.POOL]: PRN_COMMAND_REJECTION.INSUFFICIENT_AVAILABLE_BALANCE,
  [EXCEEDED_BALANCE.COMBINED]:
    PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_AVAILABLE_BALANCE
})

const ISSUE_REJECTION = Object.freeze({
  [EXCEEDED_BALANCE.POOL]: PRN_COMMAND_REJECTION.INSUFFICIENT_TOTAL_BALANCE,
  [EXCEEDED_BALANCE.COMBINED]:
    PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_TOTAL_BALANCE
})

/**
 * The state a summary-log submission opens a ledger from when none exists.
 * @type {LedgerState}
 */
const EMPTY_STATE = {
  balance: ZERO_BALANCE,
  creditTotal: 0,
  decemberCreditTotal: 0
}

/**
 * Record a summary-log submission. An empty ledger is permissible — the first
 * submission opens it. The closing balance moves by the delta of this
 * submission's credit total against the ledger's running total.
 *
 * @param {LedgerState | null} state
 * @param {import('../repository/ledger-schema.js').SummaryLogSubmittedPayload} submission
 * @returns {BalanceEvent[]}
 */
export const submitSummaryLog = (
  state,
  { summaryLogId, creditTotal, decemberCreditTotal = 0 }
) => {
  const {
    balance,
    creditTotal: previousCreditTotal,
    decemberCreditTotal: previousDecemberCreditTotal
  } = state ?? EMPTY_STATE
  return [
    {
      kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
      // Carry `decemberCreditTotal` only when this submission credits December;
      // a submission with none leaves it off, and readers coalesce to 0.
      payload: {
        summaryLogId,
        creditTotal,
        ...(decemberCreditTotal !== 0 && { decemberCreditTotal })
      },
      openingBalance: balance,
      closingBalance: closingForSummaryLogSubmitted(
        balance,
        creditTotal,
        previousCreditTotal,
        decemberCreditTotal,
        previousDecemberCreditTotal
      )
    }
  ]
}

/**
 * @param {import('../repository/ledger-schema.js').LedgerEventKind} kind
 * @param {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} opening
 * @param {import('../repository/ledger-schema.js').PrnPayload | import('../repository/ledger-schema.js').PrnAcceptedPayload} payload
 * @returns {PrnDecision}
 */
const committed = (kind, opening, payload) => ({
  status: PRN_COMMAND_STATUS.COMMITTED,
  events: [
    {
      kind,
      payload,
      openingBalance: opening,
      closingBalance: closingForPrn(opening, kind, payload.amount, payload.pool)
    }
  ]
})

/**
 * @param {PrnBalanceRejection} reason
 * @param {PrnBalanceCheck} balanceCheck
 * @returns {PrnDecision}
 */
const rejected = (reason, balanceCheck) => ({
  status: PRN_COMMAND_STATUS.REJECTED,
  reason,
  balanceCheck
})

/**
 * Ringfence available balance for a new PRN. Rejects when the tonnage exceeds
 * the lower of the pool and the combined available balance.
 *
 * @param {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} balance
 * @param {import('../repository/ledger-schema.js').PrnPayload} payload
 * @returns {PrnDecision}
 */
export const createPrn = (balance, payload) => {
  const balanceCheck = {
    tonnage: payload.amount,
    pool: payload.pool,
    poolBalance: availableForPool(balance, payload.pool),
    combinedBalance: balance.availableAmount
  }
  const exceeded = balanceExceededBy(balanceCheck)
  return exceeded
    ? rejected(RAISE_REJECTION[exceeded], balanceCheck)
    : committed(LEDGER_EVENT_KIND.PRN_CREATED, balance, payload)
}

/**
 * Deduct total balance as a PRN is issued. Rejects when the tonnage exceeds the
 * lower of the pool and the combined total balance.
 *
 * @param {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} balance
 * @param {import('../repository/ledger-schema.js').PrnPayload} payload
 * @returns {PrnDecision}
 */
export const issuePrn = (balance, payload) => {
  const balanceCheck = {
    tonnage: payload.amount,
    pool: payload.pool,
    poolBalance: amountForPool(balance, payload.pool),
    combinedBalance: balance.amount
  }
  const exceeded = balanceExceededBy(balanceCheck)
  return exceeded
    ? rejected(ISSUE_REJECTION[exceeded], balanceCheck)
    : committed(LEDGER_EVENT_KIND.PRN_ISSUED, balance, payload)
}

/**
 * Credit the ringfenced available balance back when a pending PRN is deleted.
 *
 * @param {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} balance
 * @param {import('../repository/ledger-schema.js').PrnPayload} payload
 * @returns {PrnDecision}
 */
export const cancelPrnCreation = (balance, payload) =>
  committed(LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED, balance, payload)

/**
 * Credit both balances back when an issued PRN's cancellation completes.
 *
 * @param {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} balance
 * @param {import('../repository/ledger-schema.js').PrnPayload} payload
 * @returns {PrnDecision}
 */
export const cancelIssuedPrn = (balance, payload) =>
  committed(LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE, balance, payload)

/**
 * Record a PRN acceptance. No balance movement.
 *
 * @param {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} balance
 * @param {import('../repository/ledger-schema.js').PrnAcceptedPayload} payload
 * @returns {PrnDecision}
 */
export const acceptPrn = (balance, payload) =>
  committed(LEDGER_EVENT_KIND.PRN_ACCEPTED, balance, payload)

/**
 * Record a PRN rejection (cancellation request). No balance movement.
 *
 * @param {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} balance
 * @param {import('../repository/ledger-schema.js').PrnPayload} payload
 * @returns {PrnDecision}
 */
export const rejectPrn = (balance, payload) =>
  committed(LEDGER_EVENT_KIND.PRN_REJECTED, balance, payload)

/**
 * What each kind of transfer an operator may ask for moves: the pools, and how
 * the amount is worked out from the balance. The amount is always the
 * balance's own, never the one the client sends.
 *
 * @type {Readonly<Record<import('../repository/ledger-schema.js').WasteBalanceTransferKind, {
 *   fromPool: import('../repository/ledger-schema.js').Pool,
 *   toPool: import('../repository/ledger-schema.js').Pool,
 *   amountOf: (balance: import('../repository/ledger-schema.js').LedgerBalanceSnapshot) => number
 * }>>}
 */
const ALLOWED_TRANSFERS = Object.freeze({
  [WASTE_BALANCE_TRANSFER_KIND.DECEMBER_PART_TONNE]: {
    fromPool: POOL.DECEMBER,
    toPool: POOL.GENERAL,
    amountOf: decemberPartTonneOf
  }
})

export const WASTE_BALANCE_TRANSFER_STATUS = Object.freeze(
  /** @type {const} */ ({ COMMITTED: 'committed', REJECTED: 'rejected' })
)

export const WASTE_BALANCE_TRANSFER_REJECTION = Object.freeze(
  /** @type {const} */ ({
    NOTHING_TO_TRANSFER: 'nothing-to-transfer',
    PART_TONNE_MISMATCH: 'part-tonne-mismatch'
  })
)

/**
 * @typedef {(typeof WASTE_BALANCE_TRANSFER_REJECTION)[keyof typeof WASTE_BALANCE_TRANSFER_REJECTION]} WasteBalanceTransferRejection
 */

/**
 * The transfer an operator confirmed: its kind, and the tonnage they were
 * shown.
 *
 * @typedef {{
 *   kind: import('../repository/ledger-schema.js').WasteBalanceTransferKind,
 *   tonnage: number
 * }} WasteBalanceTransferRequest
 */

/**
 * A rejection carries the amount the kind would move, so the refusal can
 * state it.
 *
 * @typedef {{
 *       status: typeof WASTE_BALANCE_TRANSFER_STATUS.COMMITTED,
 *       transfer: import('../repository/ledger-schema.js').WasteBalanceTransferredPayload,
 *       events: BalanceEvent[]
 *     }
 *   | {
 *       status: typeof WASTE_BALANCE_TRANSFER_STATUS.REJECTED,
 *       reason: WasteBalanceTransferRejection,
 *       amount: number
 *     }} WasteBalanceTransferDecision
 */

/**
 * Transfer between the pools of a balance what the kind moves, only when that
 * is the tonnage the operator confirmed.
 *
 * @param {import('../repository/ledger-schema.js').LedgerBalanceSnapshot} balance
 * @param {WasteBalanceTransferRequest} request
 * @returns {WasteBalanceTransferDecision}
 */
export const transferWasteBalance = (balance, { kind, tonnage }) => {
  const { fromPool, toPool, amountOf } = ALLOWED_TRANSFERS[kind]
  const amount = amountOf(balance)
  if (amount === 0) {
    return {
      status: WASTE_BALANCE_TRANSFER_STATUS.REJECTED,
      reason: WASTE_BALANCE_TRANSFER_REJECTION.NOTHING_TO_TRANSFER,
      amount
    }
  }
  if (!equals(tonnage, amount)) {
    return {
      status: WASTE_BALANCE_TRANSFER_STATUS.REJECTED,
      reason: WASTE_BALANCE_TRANSFER_REJECTION.PART_TONNE_MISMATCH,
      amount
    }
  }
  const payload = { transferKind: kind, amount, fromPool, toPool }
  return {
    status: WASTE_BALANCE_TRANSFER_STATUS.COMMITTED,
    transfer: payload,
    events: [
      {
        kind: LEDGER_EVENT_KIND.WASTE_BALANCE_TRANSFERRED,
        payload,
        openingBalance: balance,
        closingBalance: closingForWasteBalanceTransfer(balance, payload)
      }
    ]
  }
}
