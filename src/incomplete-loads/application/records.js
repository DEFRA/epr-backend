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
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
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
 *   header: readonly string[],
 *   rows: ReadonlyArray<unknown>[]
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
 * table can still link to, by the rule that refuses a link to a complete row,
 * in row ID order, under its table's identifying columns. Their data is read
 * in the canonical types the template's schema gives it.
 *
 * @param {RecordsRepositories} repositories
 * @param {{
 *   ledgerId: WasteBalanceLedgerId,
 *   summaryLog: SubmittedSummaryLog,
 *   linking: YearLinking
 * }} stream
 * @returns {Promise<IncompleteLoadsTable>}
 */
export const incompleteLoadsOf = async (
  repositories,
  { ledgerId, summaryLog, linking }
) => {
  const { year } = ledgerId
  const { previousYearTable: table } = linking
  const { identifyingColumns: columns, rowIdField } = table
  const rows =
    await repositories.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
      ledgerId,
      summaryLog.summaryLogId
    )
  const linkingRowIds = await linkingRowIdsOf(repositories, ledgerId)
  return {
    header: columns.flatMap(({ field, heading }) =>
      field === rowIdField ? [heading, LINKED_FROM_HEADING] : [heading]
    ),
    rows: rows
      .filter(
        (row) =>
          row.wasteRecordType === table.wasteRecordType &&
          linking.completeConditionsMetBy(row.data, year).length === 0
      )
      .sort((a, b) => byRowId(a.rowId, b.rowId))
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

/** @param {ReadonlyArray<unknown>} cells */
const encodeRow = async (cells) =>
  `${await writeToString([
    cells.map((cell) =>
      sanitiseFormulaInjection(
        cell === null || cell === undefined
          ? ''
          : /** @type {string | number} */ (cell)
      )
    )
  ])}\n`

/**
 * The CSV of the loads, header first, one line per load.
 *
 * @param {IncompleteLoadsTable} table
 * @returns {AsyncGenerator<string>}
 */
export async function* streamIncompleteLoadsCsv({ header, rows }) {
  yield encodeRow(header)
  for (const row of rows) {
    yield encodeRow(row)
  }
}
