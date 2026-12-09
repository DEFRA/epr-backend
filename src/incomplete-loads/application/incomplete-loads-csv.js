import { writeToString } from '@fast-csv/format'
import { Readable } from 'node:stream'

import { nextYear } from '#common/helpers/dates/year.js'
import { RECEIVED_LOADS_FOR_EXPORT_HEADINGS_2026 } from '#domain/summary-logs/table-schemas/exporter/received-loads-for-export-headings.js'
import { LOADS_EXPORTED_HEADINGS_2026 } from '#domain/summary-logs/table-schemas/exporter-registered-only/loads-exported-headings.js'
import { sanitiseFormulaInjection } from '#waste-records-export/index.js'
import { whyIncomplete } from '../domain/why-incomplete.js'
import {
  incompleteRowsOf,
  linkingOf,
  rowsOfLatestSubmission
} from './incomplete-rows.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { YearLinking } from '#domain/summary-logs/table-schemas/index.js'
 * @import { WasteRecordState } from '#waste-records/application/read-summary-log-row-states.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { IncompleteLoadsRepositories } from './incomplete-rows.js'
 */

const LEAD_HEADINGS = Object.freeze([
  'Row ID',
  "Linked from this year's row ID",
  'Why this load is incomplete'
])

/**
 * Only 2026 has a later year's template linking to it so far, so its headings
 * serve every year.
 *
 * @param {WasteBalanceLedgerId} ledgerId
 */
const headingsOf = ({ accreditationNumber }) =>
  accreditationNumber === null
    ? LOADS_EXPORTED_HEADINGS_2026
    : RECEIVED_LOADS_FOR_EXPORT_HEADINGS_2026

/** @param {unknown} value */
const cellOf = (value) =>
  sanitiseFormulaInjection(
    typeof value === 'number' ? value : String(value ?? '')
  )

/**
 * @param {WasteRecordState} a
 * @param {WasteRecordState} b
 */
const byRowId = (a, b) => Number(a.rowId) - Number(b.rowId)

/**
 * Each load's row ID by the row ID of the later year's row linked to it.
 *
 * @param {IncompleteLoadsRepositories} repositories
 * @param {WasteBalanceLedgerId | null} laterLedgerId
 * @param {Year} year
 * @returns {Promise<Map<string, string>>}
 */
const linkedFromOf = async (repositories, laterLedgerId, year) => {
  if (laterLedgerId === null) {
    return new Map()
  }
  const rows = await rowsOfLatestSubmission(repositories, laterLedgerId)
  return new Map(
    rows.flatMap(({ link, rowId }) =>
      link?.year === year ? [[link.rowId, rowId]] : []
    )
  )
}

/** @param {(string | number)[][]} lines */
async function* encoded(lines) {
  for (const cells of lines) {
    yield `${await writeToString([cells], { headers: false })}\n`
  }
}

/**
 * The stream's incomplete loads as CSV, header first, in row ID order. Reads
 * everything before it returns: once the response streams, its status is sent.
 *
 * @param {IncompleteLoadsRepositories} repositories
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {WasteBalanceLedgerId | null} laterLedgerId - The stream of the year after that can link to these loads, if there is one
 * @returns {Promise<Readable>}
 */
export const incompleteLoadsCsv = async (
  repositories,
  ledgerId,
  laterLedgerId
) => {
  const [rows, linkedFrom] = await Promise.all([
    incompleteRowsOf(repositories, ledgerId),
    linkedFromOf(repositories, laterLedgerId, ledgerId.year)
  ])
  const headings = headingsOf(ledgerId)
  const laterYear = nextYear(ledgerId.year)

  const lines = [
    [...LEAD_HEADINGS, ...Object.values(headings)],
    ...rows.toSorted(byRowId).map((row) => [
      row.rowId,
      linkedFrom.get(row.rowId) ?? '',
      // An incomplete row is always one a later linking table holds
      whyIncomplete(
        /** @type {YearLinking} */ (linkingOf(row, laterYear)),
        row.data
      ),
      ...Object.keys(headings).map((field) => cellOf(row.data[field]))
    ])
  ]
  return Readable.from(encoded(lines), { objectMode: false })
}
