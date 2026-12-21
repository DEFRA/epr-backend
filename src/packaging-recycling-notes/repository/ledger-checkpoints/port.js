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
 *   Move the ledger's checkpoint up to `eventNumber`, listing the ledger if it
 *   is not listed. A checkpoint never moves down.
 * @property {() => Promise<boolean>} ledgersSeeded
 *   Whether the ledgers of the PRNs stored before ledgers were registered
 *   have been listed.
 * @property {() => Promise<void>} markLedgersSeeded
 *   Record that they have.
 */

/** @typedef {() => PrnLedgerCheckpointsRepository} PrnLedgerCheckpointsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
