/** @import { WasteBalanceLedgerId } from '#waste-balances/index.js' */

/**
 * How far the stale-PRN sweep has checked one ledger: every PRN named by an
 * event numbered up to `eventNumber` was current when the sweep last looked.
 *
 * @typedef {Object} LedgerCheckpoint
 * @property {WasteBalanceLedgerId} ledgerId
 * @property {number} eventNumber
 */

/**
 * The ledgers that hold PRNs, each with the stale-PRN sweep's checkpoint on
 * it. A PRN's ledger is registered before the PRN is stored, so every ledger
 * with a stored PRN is listed.
 *
 * @typedef {Object} PrnLedgerCheckpointsRepository
 * @property {(ledgerId: WasteBalanceLedgerId) => Promise<void>} registerLedger
 *   List the ledger at checkpoint 0, unless it is already listed.
 * @property {() => Promise<LedgerCheckpoint[]>} findAll
 *   Every listed ledger with its checkpoint, in no particular order.
 * @property {(ledgerId: WasteBalanceLedgerId, eventNumber: number) => Promise<void>} advance
 *   Move a listed ledger's checkpoint up to `eventNumber`. A checkpoint never
 *   moves down, and an unlisted ledger stays unlisted, so a ledger the
 *   non-prod reset clears mid-sweep does not return.
 */

/** @typedef {() => PrnLedgerCheckpointsRepository} PrnLedgerCheckpointsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
