import { writeToString } from '@fast-csv/format'

import { streamIn } from '#application/summary-logs/classification-context.js'
import { nextYear } from '#common/helpers/dates/year.js'
import { RECEIVED_LOADS_FIELDS } from '#domain/summary-logs/table-schemas/exporter/fields.js'
import { RECEIVED_LOADS_HEADINGS_2026 } from '#domain/summary-logs/table-schemas/exporter/headings-2026.js'
import { LOADS_EXPORTED_FIELDS } from '#domain/summary-logs/table-schemas/exporter-registered-only/fields.js'
import { LOADS_EXPORTED_HEADINGS_2026 } from '#domain/summary-logs/table-schemas/exporter-registered-only/headings-2026.js'
import {
  findSchemaByWasteRecordType,
  hasTemplate,
  tableSchemasOf
} from '#domain/summary-logs/table-schemas/index.js'
import { coerceRowData } from '#domain/summary-logs/table-schemas/validation-pipeline.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { sanitiseFormulaInjection } from '#waste-records-export/index.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { ProcessingType } from '#domain/summary-logs/meta-fields.js'
 * @import { TableSchema } from '#domain/summary-logs/table-schemas/index.js'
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

const LINKED_FROM_HEADING = "Linked from this year's row ID"

const ACCREDITED_COLUMNS = Object.freeze([
  RECEIVED_LOADS_FIELDS.DATE_RECEIVED_FOR_EXPORT,
  RECEIVED_LOADS_FIELDS.TONNAGE_RECEIVED_FOR_EXPORT,
  RECEIVED_LOADS_FIELDS.DATE_OF_EXPORT,
  RECEIVED_LOADS_FIELDS.CONTAINER_NUMBER,
  RECEIVED_LOADS_FIELDS.OSR_ID,
  RECEIVED_LOADS_FIELDS.YOUR_REFERENCE
])

const REGISTERED_ONLY_COLUMNS = Object.freeze([
  LOADS_EXPORTED_FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
  LOADS_EXPORTED_FIELDS.DATE_OF_EXPORT,
  LOADS_EXPORTED_FIELDS.OSR_ID,
  LOADS_EXPORTED_FIELDS.CONTAINER_NUMBER
])

/**
 * @param {readonly string[]} columns
 * @param {Readonly<Record<string, string>>} headings
 */
const headerOf = (columns, headings) => [
  headings.ROW_ID,
  LINKED_FROM_HEADING,
  ...columns.map((column) => headings[column])
]

const ACCREDITED_LAYOUT = Object.freeze({
  processingType: PROCESSING_TYPES.EXPORTER,
  columns: ACCREDITED_COLUMNS,
  header: headerOf(ACCREDITED_COLUMNS, RECEIVED_LOADS_HEADINGS_2026)
})

const REGISTERED_ONLY_LAYOUT = Object.freeze({
  processingType: PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
  columns: REGISTERED_ONLY_COLUMNS,
  header: headerOf(REGISTERED_ONLY_COLUMNS, LOADS_EXPORTED_HEADINGS_2026)
})

/** @param {boolean} accredited */
const layoutOf = (accredited) =>
  accredited ? ACCREDITED_LAYOUT : REGISTERED_ONLY_LAYOUT

/**
 * The table of the year's template that links to the previous year's rows,
 * when the year has one.
 *
 * @param {Year} year
 * @param {ProcessingType} processingType
 */
const linkingTableIn = (year, processingType) => {
  const table = hasTemplate(year, processingType)
    ? Object.values(tableSchemasOf(year, processingType)).find(
        ({ linking }) => linking !== undefined
      )
    : undefined
  return table?.linking
    ? { wasteRecordType: table.wasteRecordType, linking: table.linking }
    : null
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
  const { processingType } = layoutOf(accredited)
  const linkingTable = linkingTableIn(nextYear(year), processingType)
  if (!linkingTable) {
    return []
  }
  const { wasteRecordType, linking } = linkingTable
  const schema = /** @type {{ schema: TableSchema }} */ (
    findSchemaByWasteRecordType(
      wasteRecordType,
      tableSchemasOf(year, processingType)
    )
  ).schema

  const rows =
    await repositories.summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
      ledgerId,
      summaryLog.summaryLogId
    )
  const linkingRowIds = await linkingRowIdsOf(repositories, ledgerId)
  return rows
    .filter(
      (row) =>
        row.wasteRecordType === wasteRecordType &&
        linking.completeConditionsMetBy(row.data, year).length === 0
    )
    .sort((a, b) => byRowId(a.rowId, b.rowId))
    .map(({ rowId, data }) => ({
      rowId,
      linkedFrom: linkingRowIds.get(rowId) ?? null,
      data: coerceRowData(data, schema).data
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
 * @param {{ accredited: boolean, loads: IncompleteLoad[] }} params
 * @returns {AsyncGenerator<string>}
 */
export async function* streamIncompleteLoadsCsv({ accredited, loads }) {
  const { columns, header } = layoutOf(accredited)
  yield await encodeRow(header)
  for (const { rowId, linkedFrom, data } of loads) {
    yield await encodeRow([
      rowId,
      linkedFrom,
      ...columns.map((column) => data[column])
    ])
  }
}
