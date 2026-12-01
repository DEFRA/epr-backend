import { nextYear } from '#common/helpers/dates/year.js'
import { MAX_AFFECTED_LATER_YEAR_ROWS } from '#domain/summary-logs/affected-later-year-rows-schema.js'
import {
  hasTemplate,
  linksYears,
  tableSchemasOf
} from '#domain/summary-logs/table-schemas/index.js'
import { summaryLogRowStatesForLedger } from '#waste-records/application/read-summary-log-row-states.js'
import { pickLedgerId } from '#waste-balances/repository/ledger-schema.js'
import { accreditationHeldIn } from './classification-context.js'
import { RECORD_CHANGE } from './record-change.js'

/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { ProcessingType } from '#domain/summary-logs/meta-fields.js' */
/** @import { AffectedLaterYearRow, AffectedLaterYearRows } from '#domain/summary-logs/affected-later-year-rows-schema.js' */
/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { WasteRecordState } from '#waste-records/application/read-summary-log-row-states.js' */
/** @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js' */
/** @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js' */
/** @import { RecordChange } from './record-change.js' */
/** @import { SubmittedSummaryLog } from './validate-issue-logging.js' */

/**
 * @param {AffectedLaterYearRow} a
 * @param {AffectedLaterYearRow} b
 */
const byTableThenRowId = (a, b) =>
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
      link && adjustedKeys.has(`${wasteRecordType}:${link.rowId}`)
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
 * An accredited log's later-year stream is that year's accreditation, whose
 * number can differ.
 *
 * @param {LaterYearReadParams} params
 * @returns {Promise<WasteRecordState[]>}
 */
const laterYearRowStatesOf = async ({
  summaryLog,
  organisationReadRepository,
  ledgerRepository,
  summaryLogRowStatesRepository
}) => {
  const year = nextYear(summaryLog.year)
  const ledgerId = { ...pickLedgerId(summaryLog), year }
  const readFrom = (/** @type {typeof ledgerId} */ id) =>
    summaryLogRowStatesForLedger({
      ...id,
      ledgerRepository,
      summaryLogRowStatesRepository
    })

  if (summaryLog.accreditationNumber === null) {
    return readFrom(ledgerId)
  }

  const accreditation = await accreditationHeldIn({
    organisationReadRepository,
    organisationNumber: summaryLog.organisationNumber,
    registrationNumber: summaryLog.registrationNumber,
    year
  })
  return accreditation
    ? readFrom({
        ...ledgerId,
        accreditationNumber: accreditation.accreditationNumber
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
 *   processingType: ProcessingType,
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
  if (!recordChanges || !linksFrom(nextYear(year), processingType)) {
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
