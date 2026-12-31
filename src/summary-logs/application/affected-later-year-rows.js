import { nextYear } from '#common/helpers/dates/year.js'
import { MAX_AFFECTED_LATER_YEAR_ROWS } from '#summary-logs/domain/affected-later-year-rows-schema.js'
import {
  hasTemplate,
  linksYears,
  tableSchemasOf
} from '#summary-logs/domain/table-schemas/index.js'
import {
  summaryLogRowStatesForLedger,
  recordKey
} from '#waste-records/index.js'
import { streamIn } from './classification-context.js'
import { RECORD_CHANGE } from './record-change.js'
import { latestSubmittedSummaryLog } from '#waste-balances/index.js'

/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { ProcessingType } from '#summary-logs/domain/meta-fields.js' */
/** @import { AffectedLaterYearRow, AffectedLaterYearRows } from '#summary-logs/domain/affected-later-year-rows-schema.js' */
/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { WasteRecordState } from '#waste-records/index.js' */
/** @import { SummaryLogRowStatesRepository } from '#waste-records/index.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/index.js' */
/** @import { RecordChange } from './record-change.js' */
/** @import { SubmittedSummaryLog } from './validate-issue-logging.js' */

/**
 * @param {Pick<AffectedLaterYearRow, 'wasteRecordType' | 'rowId'>} a
 * @param {Pick<AffectedLaterYearRow, 'wasteRecordType' | 'rowId'>} b
 */
export const byTableThenRowId = (a, b) =>
  a.wasteRecordType.localeCompare(b.wasteRecordType) ||
  Number(a.rowId) - Number(b.rowId)

/**
 * @param {{
 *   year: Year,
 *   adjustedKeys: Set<string>,
 *   laterYearRowStates: WasteRecordState[]
 * }} params
 * @returns {AffectedLaterYearRows}
 */
export const affectedRowsAmong = ({
  year,
  adjustedKeys,
  laterYearRowStates
}) => {
  const rows = laterYearRowStates
    .flatMap(({ wasteRecordType, rowId, link }) =>
      link && adjustedKeys.has(recordKey(wasteRecordType, link.rowId))
        ? [{ wasteRecordType, rowId, link: { rowId: link.rowId } }]
        : []
    )
    .sort(byTableThenRowId)

  return {
    year: nextYear(year),
    count: rows.length,
    rows: rows.slice(0, MAX_AFFECTED_LATER_YEAR_ROWS)
  }
}

/**
 * @typedef {{
 *   summaryLog: SubmittedSummaryLog,
 *   organisationReadRepository: OrganisationReadRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
 * }} LaterYearReadParams
 */

/**
 * @param {LaterYearReadParams} params
 * @returns {Promise<WasteRecordState[]>}
 */
const laterYearRowStatesOf = async ({
  summaryLog,
  organisationReadRepository,
  ledgerRepository,
  summaryLogRowStatesRepository
}) => {
  const { ledgerId } = await streamIn({
    organisationReadRepository,
    summaryLog,
    year: nextYear(summaryLog.year)
  })
  return ledgerId
    ? summaryLogRowStatesForLedger({
        ...ledgerId,
        ledgerRepository,
        latestSubmittedSummaryLog,
        summaryLogRowStatesRepository
      })
    : []
}

/**
 * @param {Year} year
 * @param {ProcessingType} processingType
 */
const linksFrom = (year, processingType) =>
  hasTemplate(year, processingType) &&
  linksYears(tableSchemasOf(year, processingType))

/**
 * Null when not looked for (ADR-0062).
 *
 * @param {LaterYearReadParams & {
 *   processingType: ProcessingType | undefined,
 *   recordChanges: Map<string, RecordChange> | null
 * }} params
 * @returns {Promise<AffectedLaterYearRows | null>}
 */
export const affectedLaterYearRowsOf = async ({
  processingType,
  recordChanges,
  ...readParams
}) => {
  const { year } = readParams.summaryLog
  if (
    !recordChanges ||
    processingType === undefined ||
    !linksFrom(nextYear(year), processingType)
  ) {
    return null
  }

  const adjustedKeys = new Set(
    [...recordChanges]
      .filter(([, change]) => change === RECORD_CHANGE.ADJUSTED)
      .map(([key]) => key)
  )
  const laterYearRowStates =
    adjustedKeys.size === 0 ? [] : await laterYearRowStatesOf(readParams)
  return affectedRowsAmong({ year, adjustedKeys, laterYearRowStates })
}
