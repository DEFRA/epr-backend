/** @import {SummaryLogFileId} from '#summary-logs/domain/ids.js' */
/**
 * Storage-level port for summary-log row states (ADR-0037 Stage 1).
 *
 * One document per *distinct committed state* of a row, carrying a
 * `summaryLogIds` membership array of every submission that committed that
 * exact `(data, classification)`. The dedup comparison and membership growth
 * are the only behaviour where two correct adapters could differ; everything
 * downstream (committed-state reads, row history) is a query over the same
 * documents.
 *
 * Invariants the adapters must hold (ADR-0037 calls these "disciplinary"):
 * `data` and `classification` never change once written; `summaryLogIds` only
 * ever grows; `upsertSummaryLogRowStates` is an idempotent no-op on a repeated
 * submission.
 */

/**
 * @typedef {import('./schema.js').SummaryLogRowState} SummaryLogRowState
 */

/**
 * @typedef {import('./schema.js').SummaryLogRowStateInsert} SummaryLogRowStateInsert
 */

/**
 * @typedef {import('./schema.js').SummaryLogRowStateEntry} SummaryLogRowStateEntry
 */

/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { WasteRecordType } from '#waste-records/domain/model.js' */
/** @import { PeriodFilter } from './period-filter.js' */

/**
 * A row as it was submitted, carrying no waste-balance classification.
 *
 * @typedef {WasteBalanceLedgerId & Pick<SummaryLogRowState, 'wasteRecordType' | 'processingType' | 'data'>} SubmittedRowState
 */

/**
 * @typedef {import('#waste-records/application/read-summary-log-row-states.js').WasteRecordState} WasteRecordState
 */

/**
 * @typedef {Object} SummaryLogRowStatesRepository
 * @property {(ledgerId: WasteBalanceLedgerId, summaryLogRowStates: SummaryLogRowStateEntry[], summaryLogId: SummaryLogFileId) => Promise<void>} upsertSummaryLogRowStates
 *   For each row, find the existing state document for that row identity whose
 *   coerced `data` and `classification` equal the incoming entry. If one
 *   exists, `$addToSet` `summaryLogId` onto its membership; otherwise insert a
 *   new state document whose membership starts with `summaryLogId` and which
 *   stores the numbers `ledgerId` carries. Idempotent:
 *   re-running the same submission adds no document and no membership entry.
 *   A summary log holds one state per row: a write that would give a row a
 *   second state under `summaryLogId` rejects with
 *   `SummaryLogRowStateConflictError`, and that second state is never stored.
 *   A write that resolves leaves `summaryLogId` holding the incoming state of
 *   every row it was given. A rejected write may already have stored its other
 *   rows.
 * @property {(ledgerId: WasteBalanceLedgerId, summaryLogId: SummaryLogFileId) => Promise<WasteRecordState[]>} findWasteRecordStatesForSummaryLog
 *   Return the waste record states `ledgerId` holds at the summary log
 *   `summaryLogId`. A row state belongs to the ledger that wrote it, so the
 *   summary log alone does not identify one: the same `summaryLogId` under a
 *   different ledger identity matches nothing. The storage id, the
 *   `summaryLogIds` membership and the ledger identity the caller supplied stay
 *   behind the port.
 * @property {(ledgerId: WasteBalanceLedgerId, summaryLogId: SummaryLogFileId, filter: PeriodFilter) => Promise<WasteRecordState[]>} findWasteRecordStatesInPeriod
 *   As `findWasteRecordStatesForSummaryLog`, narrowed to the rows `filter`
 *   places in its period.
 * @property {(organisationNumber: OrganisationNumber, registrationNumber: RegistrationNumber, fileId: SummaryLogFileId) => Promise<SummaryLogRowState[]>} findRowStatesForSummaryLogFile
 *   Return the row states one submission committed, addressed by the *file*
 *   id the waste balance ledger records — `summaryLog.file.id`, not the
 *   summary log document's id. Spans every ledger partition of the
 *   registration, so a caller that does not know the accreditation reads it
 *   back off the rows.
 * @property {(ledgerId: WasteBalanceLedgerId, summaryLogId: SummaryLogFileId, rows: { wasteRecordType: WasteRecordType, rowIds: string[] }) => Promise<SummaryLogRowState[]>} findRowStatesInSummaryLog
 *   Return the states `ledgerId` holds at the summary log `summaryLogId` for
 *   the named rows of one waste record type, with their storage ids: what a
 *   later year's linked rows are filled in from (ADR-0060). A named row the
 *   summary log does not hold is absent from the result.
 * @property {(summaryLogIds: SummaryLogFileId[]) => AsyncIterable<SubmittedRowState>} streamRowStatesForSummaryLogs
 *   Yield each state document whose membership contains at least one of
 *   `summaryLogIds`, at most once however many of them it holds.
 * @property {(ledgerId: WasteBalanceLedgerId, summaryLogId: SummaryLogFileId, rows: { wasteRecordType: WasteRecordType, dataFields: readonly string[] }) => AsyncIterable<RowData>} streamRowDataInSummaryLog
 *   Yield each row of one waste record type that `ledgerId` holds at the
 *   summary log `summaryLogId`, its data cut to `dataFields`. The narrow
 *   read for a caller that needs a few fields of many rows, and may stop
 *   early: stopping releases the read. Order unspecified.
 */

/**
 * @typedef {{ rowId: string, data: Record<string, unknown> }} RowData
 */

/**
 * @typedef {() => SummaryLogRowStatesRepository} SummaryLogRowStatesRepositoryFactory
 */

/**
 * One registration's tonnage for one month and operator type.
 *
 * @typedef {{
 *   organisationNumber: OrganisationNumber
 *   registrationNumber: RegistrationNumber
 *   year: number
 *   monthNumber: number
 *   month: string
 *   type: string
 *   totalTonnage: number
 * }} RegistrationTonnage
 */

/**
 * Sums the tonnage of the row states in the given summary logs, by
 * registration, month and operator type.
 *
 * @typedef {(summaryLogIds: string[]) => Promise<RegistrationTonnage[]>} FindRegistrationTonnages
 */

/**
 * Reads tonnage totals from the row states.
 *
 * @typedef {{ findRegistrationTonnages: FindRegistrationTonnages }} TonnageQuery
 */

/**
 * Raised by `upsertSummaryLogRowStates` when a row would hold two states under
 * one summary log, so the log's rows would no longer reproduce its credit.
 */
export class SummaryLogRowStateConflictError extends Error {
  /** @type {SummaryLogFileId} */
  summaryLogId

  /**
   * @param {SummaryLogFileId} summaryLogId
   * @param {{ wasteRecordType: string, rowId: string }} row
   */
  constructor(summaryLogId, { wasteRecordType, rowId }) {
    super(
      `Summary log ${summaryLogId} already holds a different state for ${wasteRecordType} row ${rowId}`
    )
    this.name = 'SummaryLogRowStateConflictError'
    this.summaryLogId = summaryLogId
  }
}
