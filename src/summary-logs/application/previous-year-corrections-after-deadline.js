import { isDeepStrictEqual } from 'node:util'

import { previousYear } from '#common/helpers/dates/year.js'
import { MAX_PREVIOUS_YEAR_CORRECTED_ROWS } from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js'
import { recordKey } from '#waste-records/index.js'

import { byTableThenRowId } from './affected-later-year-rows.js'

/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { PreviousYearCorrectedRow, PreviousYearCorrectionsAfterDeadline } from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js' */
/** @import { TableSchemas } from '#summary-logs/domain/table-schemas/index.js' */
/** @import { WasteRecordState } from '#waste-records/index.js' */
/** @import { ValidatedWasteRecord } from './transform-from-summary-log.js' */
/** @import { RecordChange } from './record-change.js' */

/** @param {TableSchemas} tableSchemas */
const tellsOperatorAboutCorrectionsAfterDeadline = (tableSchemas) =>
  Object.values(tableSchemas).some(
    ({ linking }) =>
      linking !== undefined &&
      linking.shownWhenCorrectedAfterDeadline.length > 0
  )

/**
 * The corrections this upload makes that the latest submitted log does not
 * already hold: every one on a row new to the log or linked to a different
 * previous year row since, and on any other row only the columns whose value
 * has changed since, so a correction is told once.
 *
 * Null when not looked for, as for affected later-year rows (ADR-0062).
 *
 * @param {{
 *   summaryLogYear: Year,
 *   classificationContext: { tableSchemas: TableSchemas },
 *   recordChanges: Map<string, RecordChange> | null,
 *   submittedRowStatesByKey: Map<string, WasteRecordState>,
 *   wasteRecords: ValidatedWasteRecord[],
 *   rowsCorrectedAfterDeadline: readonly PreviousYearCorrectedRow[]
 * }} params
 * @returns {PreviousYearCorrectionsAfterDeadline | null}
 */
export const previousYearCorrectionsAfterDeadlineOf = ({
  summaryLogYear,
  classificationContext,
  recordChanges,
  submittedRowStatesByKey,
  wasteRecords,
  rowsCorrectedAfterDeadline
}) => {
  if (
    recordChanges === null ||
    !tellsOperatorAboutCorrectionsAfterDeadline(
      classificationContext.tableSchemas
    )
  ) {
    return null
  }

  const correctedRowsByKey = new Map(
    rowsCorrectedAfterDeadline.map((row) => [
      recordKey(row.wasteRecordType, row.rowId),
      row
    ])
  )
  const rows = wasteRecords
    .flatMap(({ record }) => {
      const key = recordKey(record.type, record.rowId)
      const correctedRow = correctedRowsByKey.get(key)
      if (correctedRow === undefined) {
        return []
      }
      const submitted = submittedRowStatesByKey.get(key)
      const fields =
        submitted?.link?.rowId !== correctedRow.previousYearRowId
          ? correctedRow.fields
          : correctedRow.fields.filter(
              ({ field }) =>
                !isDeepStrictEqual(submitted.data[field], record.data[field])
            )
      return fields.length === 0 ? [] : [{ ...correctedRow, fields }]
    })
    .sort(byTableThenRowId)

  return {
    previousYear: previousYear(summaryLogYear),
    count: rows.length,
    rows: rows.slice(0, MAX_PREVIOUS_YEAR_CORRECTED_ROWS)
  }
}
