/**
 * Packaging recycling notes
 *
 * Creates PRNs, moves them through their statuses and serves them, with the
 * tonnage they issue. Its README names the module's entry points.
 *
 * @module packaging-recycling-notes
 */

export { ISSUED_PRN_STATUSES, PRN_STATUS } from './domain/model.js'
export { LEDGER_EVENT_KIND_TO_PRN_STATUS } from './domain/prn-transition.js'
export {
  DECEMBER_WASTE_DECLARATION_WINDOW_STATUS,
  decemberWasteDeclarationWindow
} from './domain/december-waste-window.js'
export { getIssuedTonnage } from './application/get-issued-tonnage.js'

/** @typedef {import('./application/prn-events.plugin.js').PrnEvents} PrnEvents */
/** @typedef {import('./domain/december-waste-window.js').DecemberWasteWindow} DecemberWasteWindow */
/** @typedef {import('./domain/model.js').PackagingRecyclingNote} PackagingRecyclingNote */
/** @typedef {import('./repository/port.js').FindByIdsParams} FindByIdsParams */
/** @typedef {import('./repository/port.js').PackagingRecyclingNotesRepository} PackagingRecyclingNotesRepository */
/** @typedef {import('./repository/ledger-checkpoints/port.js').PrnLedgerCheckpointsRepository} PrnLedgerCheckpointsRepository */
