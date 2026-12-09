import { nextYear } from '#common/helpers/dates/year.js'
import {
  findSchemaByWasteRecordType,
  hasTemplate,
  tableSchemasOf
} from '#domain/summary-logs/table-schemas/index.js'
import { latestSubmittedSummaryLog } from '#waste-balances/application/latest-submitted-summary-log.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { WasteRecordState } from '#waste-records/application/read-summary-log-row-states.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 */

/**
 * @typedef {{
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
 * }} IncompleteLoadsRepositories
 */

/**
 * How the later year's table links to the row's table, when it does.
 *
 * @param {WasteRecordState} row
 * @param {Year} laterYear
 */
export const linkingOf = ({ processingType, wasteRecordType }, laterYear) =>
  hasTemplate(laterYear, processingType)
    ? findSchemaByWasteRecordType(
        wasteRecordType,
        tableSchemasOf(laterYear, processingType)
      )?.schema.linking
    : undefined

/**
 * A row the later year can still link to: one of a linking table's rows that
 * meets none of its complete conditions, read from the data as stored.
 *
 * @param {Year} year
 * @returns {(row: WasteRecordState) => boolean}
 */
const isIncompleteIn = (year) => (row) => {
  const linking = linkingOf(row, nextYear(year))
  return (
    linking !== undefined &&
    linking.completeConditionsMetBy(row.data, year).length === 0
  )
}

/**
 * @param {IncompleteLoadsRepositories} repositories
 * @param {WasteBalanceLedgerId} ledgerId
 * @returns {Promise<WasteRecordState[]>}
 */
export const rowsOfLatestSubmission = async (
  { ledgerRepository, summaryLogRowStatesRepository },
  ledgerId
) => {
  const latest = await latestSubmittedSummaryLog(ledgerRepository, ledgerId)
  return latest
    ? summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
        ledgerId,
        latest.summaryLogId
      )
    : []
}

/**
 * The incomplete rows of the stream's latest submitted summary log.
 *
 * @param {IncompleteLoadsRepositories} repositories
 * @param {WasteBalanceLedgerId} ledgerId
 */
export const incompleteRowsOf = async (repositories, ledgerId) =>
  (await rowsOfLatestSubmission(repositories, ledgerId)).filter(
    isIncompleteIn(ledgerId.year)
  )

/**
 * Whether the stream's latest submitted summary log has an incomplete row.
 *
 * @param {IncompleteLoadsRepositories} repositories
 * @param {WasteBalanceLedgerId} ledgerId
 */
export const hasIncompleteLoads = async (repositories, ledgerId) =>
  (await rowsOfLatestSubmission(repositories, ledgerId)).some(
    isIncompleteIn(ledgerId.year)
  )
