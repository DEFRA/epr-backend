import { writeToString } from '@fast-csv/format'

import { streamIn } from '#application/summary-logs/classification-context.js'
import { nextYear } from '#common/helpers/dates/year.js'
import { RECEIVED_LOADS_FIELDS } from '#domain/summary-logs/table-schemas/exporter/fields.js'
import { RECEIVED_LOADS_HEADINGS_2026 } from '#domain/summary-logs/table-schemas/exporter/headings-2026.js'
import {
  RECEIVED_LOADS_FOR_EXPORT,
  RECEIVED_LOADS_FOR_EXPORT_2027
} from '#domain/summary-logs/table-schemas/exporter/received-loads-for-export.js'
import { LOADS_EXPORTED_FIELDS } from '#domain/summary-logs/table-schemas/exporter-registered-only/fields.js'
import { LOADS_EXPORTED_HEADINGS_2026 } from '#domain/summary-logs/table-schemas/exporter-registered-only/headings-2026.js'
import {
  LOADS_EXPORTED,
  LOADS_EXPORTED_2027
} from '#domain/summary-logs/table-schemas/exporter-registered-only/loads-exported.js'
import { coerceRowData } from '#domain/summary-logs/table-schemas/validation-pipeline.js'
import { sanitiseFormulaInjection } from '#waste-records-export/index.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { TableSchema, YearLinking } from '#domain/summary-logs/table-schemas/index.js'
 * @import { OrganisationReadRepository } from '#organisation-read-model/index.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { WasteRecordState } from '#waste-records/application/read-summary-log-row-states.js'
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
 *   rowId: string,
 *   linkedFrom: string | null,
 *   data: Record<string, unknown>
 * }} IncompleteLoad
 */

/**
 * The year's table that holds the loads, the next year's rule for whether a
 * row of it can still be linked, and the columns a download names a load by.
 *
 * @typedef {{
 *   table: Pick<TableSchema, 'wasteRecordType' | 'unfilledValues' | 'validationSchema'>,
 *   linking: Pick<YearLinking, 'completeConditionsMetBy'>,
 *   columns: readonly string[],
 *   header: readonly string[]
 * }} Layout
 */

const LINKED_FROM_HEADING = "Linked from this year's row ID"

/**
 * @template {string} Column
 * @param {readonly Column[]} columns
 * @param {Readonly<Record<Column | 'ROW_ID', string>>} headings
 * @returns {string[]}
 */
const headerOf = (columns, headings) => [
  headings.ROW_ID,
  LINKED_FROM_HEADING,
  ...columns.map((column) => headings[column])
]

const ACCREDITED_COLUMNS_2026 = Object.freeze([
  RECEIVED_LOADS_FIELDS.DATE_RECEIVED_FOR_EXPORT,
  RECEIVED_LOADS_FIELDS.TONNAGE_RECEIVED_FOR_EXPORT,
  RECEIVED_LOADS_FIELDS.DATE_OF_EXPORT,
  RECEIVED_LOADS_FIELDS.CONTAINER_NUMBER,
  RECEIVED_LOADS_FIELDS.OSR_ID,
  RECEIVED_LOADS_FIELDS.YOUR_REFERENCE
])

const REGISTERED_ONLY_COLUMNS_2026 = Object.freeze([
  LOADS_EXPORTED_FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
  LOADS_EXPORTED_FIELDS.DATE_OF_EXPORT,
  LOADS_EXPORTED_FIELDS.OSR_ID,
  LOADS_EXPORTED_FIELDS.CONTAINER_NUMBER
])

/**
 * Only years a later year's template links to. Each year's headings are its
 * own template's, so a year is added with its next year's template.
 *
 * @type {Readonly<Record<number, { accredited: Layout, registeredOnly: Layout }>>}
 */
const LAYOUTS_BY_YEAR = Object.freeze({
  2026: {
    accredited: {
      table: RECEIVED_LOADS_FOR_EXPORT,
      linking: RECEIVED_LOADS_FOR_EXPORT_2027.linking,
      columns: ACCREDITED_COLUMNS_2026,
      header: headerOf(ACCREDITED_COLUMNS_2026, RECEIVED_LOADS_HEADINGS_2026)
    },
    registeredOnly: {
      table: LOADS_EXPORTED,
      linking: LOADS_EXPORTED_2027.linking,
      columns: REGISTERED_ONLY_COLUMNS_2026,
      header: headerOf(
        REGISTERED_ONLY_COLUMNS_2026,
        LOADS_EXPORTED_HEADINGS_2026
      )
    }
  }
})

/**
 * @param {Year} year
 * @param {boolean} accredited
 * @returns {Layout}
 */
const layoutOf = (year, accredited) => {
  const layouts = LAYOUTS_BY_YEAR[year]
  if (!layouts) {
    throw new Error(`No incomplete loads layout for ${year}`)
  }
  return accredited ? layouts.accredited : layouts.registeredOnly
}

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
  const next = await streamIn({
    organisationReadRepository: repositories.organisationReadRepository,
    summaryLog: ledgerId,
    year: nextYear(ledgerId.year)
  })
  const latest =
    next.ledgerId &&
    (await latestSubmittedSummaryLog(
      repositories.ledgerRepository,
      next.ledgerId
    ))
  /** @type {WasteRecordState[]} */
  const rows = latest
    ? await repositories.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        /** @type {WasteBalanceLedgerId} */ (next.ledgerId),
        latest.summaryLogId
      )
    : []
  return new Map(
    rows.flatMap(({ rowId, link }) => (link ? [[link.rowId, rowId]] : []))
  )
}

/**
 * The loads of the stream's latest submitted log that the next year's linking
 * table can still link to, by the rule that refuses a link to a complete row,
 * in row ID order. Their data is read in the canonical types the template's
 * schema gives it.
 *
 * @param {RecordsRepositories} repositories
 * @param {{
 *   accredited: boolean,
 *   ledgerId: WasteBalanceLedgerId,
 *   summaryLog: SubmittedSummaryLog
 * }} stream
 * @returns {Promise<IncompleteLoad[]>}
 */
export const incompleteLoadsOf = async (
  repositories,
  { accredited, ledgerId, summaryLog }
) => {
  const { year } = ledgerId
  const { table, linking } = layoutOf(year, accredited)
  const rows =
    await repositories.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
      ledgerId,
      summaryLog.summaryLogId
    )
  const linkingRowIds = await linkingRowIdsOf(repositories, ledgerId)
  return rows
    .filter(
      (row) =>
        row.wasteRecordType === table.wasteRecordType &&
        linking.completeConditionsMetBy(row.data, year).length === 0
    )
    .sort((a, b) => byRowId(a.rowId, b.rowId))
    .map(({ rowId, data }) => ({
      rowId,
      linkedFrom: linkingRowIds.get(rowId) ?? null,
      data: coerceRowData(data, table).data
    }))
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
 * @param {{ year: Year, accredited: boolean, loads: IncompleteLoad[] }} params
 * @returns {AsyncGenerator<string>}
 */
export async function* streamIncompleteLoadsCsv({ year, accredited, loads }) {
  const { columns, header } = layoutOf(year, accredited)
  yield await encodeRow(header)
  for (const { rowId, linkedFrom, data } of loads) {
    yield await encodeRow([
      rowId,
      linkedFrom,
      ...columns.map((column) => data[column])
    ])
  }
}
