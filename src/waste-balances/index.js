/**
 * Waste balances
 *
 * The waste balance ledger of each registration and accreditation and year,
 * the rules that classify waste records against it, the PRN commands that
 * draw on its balance, and the transfers between its pools. Its README names the module's entry points.
 *
 * @module waste-balances
 */

export {
  isSameLedger,
  LEDGER_EVENT_KIND,
  ledgerIdAtPath,
  ledgerIdKeys,
  ledgerKey,
  pickLedgerId,
  POOL,
  summaryLogSubmittedTotalsSchema,
  WASTE_BALANCE_NAME,
  WASTE_BALANCE_TRANSFER_KIND,
  ZERO_BALANCE
} from './repository/ledger-schema.js'
export { WASTE_BALANCE_EVENTS_COLLECTION_NAME } from './repository/ledger-collection.js'
export { LedgerSlotConflictError } from './repository/ledger-port.js'

export {
  classifyRecordForWasteBalance,
  WASTE_BALANCE_OUTCOME
} from './domain/waste-balance-classification.js'
export {
  acceptPrn,
  cancelIssuedPrn,
  cancelPrnCreation,
  createPrn,
  issuePrn,
  PRN_COMMAND_REJECTION,
  PRN_COMMAND_STATUS,
  rejectPrn
} from './domain/commands.js'
export {
  availableForPool,
  balanceExceededBy,
  EXCEEDED_BALANCE
} from './domain/pool-balances.js'
export {
  contributionFor,
  processingTypeFor
} from './domain/credited-tonnage.js'

export {
  classificationContextOf,
  indexByLedger,
  ledgerClassificationContextOf,
  previousYearClassificationContextOf,
  validityOf
} from './application/read-model-accreditations.js'
export {
  decemberCreditTotalFor,
  decemberRowCountFor
} from './application/december-credit-total.js'
export { latestSubmittedSummaryLog } from './application/latest-submitted-summary-log.js'
export { toLedgerUser } from './application/ledger-user.js'
export { reclassifyWasteRecordState } from './application/reclassify-waste-record-states.js'
export {
  classifyWasteRecord,
  getTargetAmount
} from './application/target-amount.js'
export { createWasteBalanceService } from './application/waste-balance-service.js'

/** @typedef {import('./repository/ledger-schema.js').LedgerBalanceSnapshot} LedgerBalanceSnapshot */
/** @typedef {import('./repository/ledger-schema.js').LedgerEvent} LedgerEvent */
/** @typedef {import('./repository/ledger-schema.js').LedgerEventInsert} LedgerEventInsert */
/** @typedef {import('./repository/ledger-schema.js').LedgerEventKind} LedgerEventKind */
/** @typedef {import('./repository/ledger-schema.js').Pool} Pool */
/** @typedef {import('./repository/ledger-schema.js').PrnAcceptedPayload} PrnAcceptedPayload */
/** @typedef {import('./repository/ledger-schema.js').PrnIssuedPayload} PrnIssuedPayload */
/** @typedef {import('./repository/ledger-schema.js').SummaryLogSubmittedTotals} SummaryLogSubmittedTotals */
/** @typedef {import('./repository/ledger-schema.js').WasteBalanceLedgerId} WasteBalanceLedgerId */
/** @typedef {import('./repository/ledger-schema.js').WasteBalanceTransferKind} WasteBalanceTransferKind */
/** @typedef {import('./repository/ledger-port.js').LatestSubmittedSummaryLogPerLedger} LatestSubmittedSummaryLogPerLedger */
/** @typedef {import('./repository/ledger-port.js').WasteBalanceLedgerRepository} WasteBalanceLedgerRepository */
/** @typedef {import('./domain/waste-balance-classification.js').ClassificationContextFor} ClassificationContextFor */
/** @typedef {import('./domain/waste-balance-classification.js').RowClassificationContext} RowClassificationContext */
/** @typedef {import('./domain/waste-balance-classification.js').WasteBalanceOutcome} WasteBalanceOutcome */
/** @typedef {import('./domain/commands.js').BalanceEvent} BalanceEvent */
/** @typedef {import('./domain/commands.js').PrnBalanceCheck} PrnBalanceCheck */
/** @typedef {import('./domain/commands.js').PrnBalanceRejection} PrnBalanceRejection */
/** @typedef {import('./domain/commands.js').PrnDecision} PrnDecision */
/** @typedef {import('./domain/pool-balances.js').ExceededBalance} ExceededBalance */
/** @typedef {import('./domain/credited-tonnage.js').AccreditationContext} AccreditationContext */
/** @typedef {import('./domain/credited-tonnage.js').CreditableWasteRecordState} CreditableWasteRecordState */
/** @typedef {import('./application/read-model-accreditations.js').LedgerAccreditation} LedgerAccreditation */
/** @typedef {import('./application/reclassify-waste-record-states.js').ReclassificationContext} ReclassificationContext */
/** @typedef {import('./application/waste-balance-service.js').BalanceForUpdate} BalanceForUpdate */
/** @typedef {ReturnType<typeof import('./application/waste-balance-service.js').createWasteBalanceService>} WasteBalanceService */
