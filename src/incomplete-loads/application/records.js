import { writeToString } from '@fast-csv/format'

import { streamIn } from '#application/summary-logs/classification-context.js'
import { nextYear } from '#common/helpers/dates/year.js'
import { coerceRowData } from '#domain/summary-logs/table-schemas/validation-pipeline.js'
import { sanitiseFormulaInjection } from '#waste-records-export/index.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'

/**
 * @import { YearLinking } from '#domain/summary-logs/table-schemas/index.js'
 * @import { OrganisationReadRepository } from '#organisation-read-model/index.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { SummaryLogRowStatesRepository, WasteRecordState } from '#waste-records/repository/port.js'
 * @import { SubmittedSummaryLog } from './status.js'
 */

/**
 * @typedef {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
 * }} RecordsRepositories
 */

/**
 * @typedef {{
 *   ledgerId: WasteBalanceLedgerId,
 *   summaryLog: SubmittedSummaryLog,
 *   linking: YearLinking
 * }} IncompleteLoadsStream
 */

/** @typedef {string | number | null | undefined} Cell */

/**
 * @typedef {{
 *   header: readonly string[],
 *   rows: ReadonlyArray<Cell>[]
 * }} IncompleteLoadsTable
 */

const LINKED_FROM_HEADING = "Linked from this year's row ID"

/** Natural order, so row 999 comes before row 1000. */
const byRowId = new Intl.Collator(undefined, { numeric: true }).compare

/**
 * Each previous-year row ID the next year's latest submitted log links to,
 * with the ID of the row linking it.
 *
 * @param {RecordsRepositories} repositories
 * @param {WasteBalanceLedgerId} ledgerId
 * @returns {Promise<Map<string, string>>}
 */
const linkingRowIdsOf = async (repositories, ledgerId) => {
  const { ledgerId: nextLedgerId } = await streamIn({
    organisationReadRepository: repositories.organisationReadRepository,
    summaryLog: ledgerId,
    year: nextYear(ledgerId.year)
  })
  if (!nextLedgerId) {
    return new Map()
  }
  const latest = await latestSubmittedSummaryLog(
    repositories.ledgerRepository,
    nextLedgerId
  )
  if (!latest) {
    return new Map()
  }
  const rows =
    await repositories.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
      nextLedgerId,
      latest.summaryLogId
    )
  return new Map(
    rows.flatMap(({ rowId, link }) => (link ? [[link.rowId, rowId]] : []))
  )
}

/**
 * The loads of the stream's latest submitted log that the next year's linking
 * table can still link to, by the rule that refuses a link to a complete row.
 *
 * @param {Pick<RecordsRepositories, 'summaryLogRowStatesRepository'>} repositories
 * @param {IncompleteLoadsStream} stream
 */
export const incompleteLoadsOf = async (
  { summaryLogRowStatesRepository },
  { ledgerId, summaryLog, linking }
) => {
  const rows =
    await summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
      ledgerId,
      summaryLog.summaryLogId
    )
  return rows.filter(
    (row) =>
      row.wasteRecordType === linking.previousYearTable.wasteRecordType &&
      linking.completeConditionsMetBy(row.data, ledgerId.year).length === 0
  )
}

/**
 * The incomplete loads in row ID order, under their table's identifying
 * columns. Their data is read in the canonical types the template's schema
 * gives it.
 *
 * @param {RecordsRepositories} repositories
 * @param {IncompleteLoadsStream & {
 *   loads: [WasteRecordState, ...WasteRecordState[]]
 * }} stream
 * @returns {Promise<IncompleteLoadsTable>}
 */
export const incompleteLoadsTableOf = async (
  repositories,
  { ledgerId, linking, loads }
) => {
  const { previousYearTable: table } = linking
  const { identifyingColumns: columns, rowIdField } = table
  const linkingRowIds = await linkingRowIdsOf(repositories, ledgerId)
  return {
    header: columns.flatMap(({ field, heading }) =>
      field === rowIdField ? [heading, LINKED_FROM_HEADING] : [heading]
    ),
    rows: loads
      .toSorted((a, b) => byRowId(a.rowId, b.rowId))
      .map(({ rowId, data }) => {
        const coerced = coerceRowData(data, table).data
        return columns.flatMap(({ field }) =>
          field === rowIdField
            ? [rowId, linkingRowIds.get(rowId)]
            : [coerced[field]]
        )
      })
  }
}

/**
 * The CSV of the loads, header first, one line per load.
 *
 * @param {IncompleteLoadsTable} table
 * @returns {Promise<string>}
 */
export const incompleteLoadsCsv = ({ header, rows }) =>
  writeToString(
    [header, ...rows].map((cells) =>
      cells.map((cell) => sanitiseFormulaInjection(cell ?? ''))
    ),
    { includeEndRowDelimiter: true }
  )
