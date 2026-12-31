import { columnsGivenDifferently } from './rules/previous-year-row-value-differs.js'

/** @import {WasteRecordType} from '#waste-records/index.js' */
/** @import {PreviousYearCorrectedRow} from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js' */
/** @import {ComparedLinkedRow} from './index.js' */

/**
 * The columns the operator is told about that a linked row gives differently
 * once the previous year can no longer be corrected. Each is suppliable, so the
 * linked row's value is the one used.
 *
 * @param {ComparedLinkedRow} linkedRow
 * @param {WasteRecordType} wasteRecordType
 * @returns {PreviousYearCorrectedRow[]}
 */
export const correctionAfterDeadlineOf = (linkedRow, wasteRecordType) => {
  if (linkedRow.correctionDeadline.isStillCorrectable) {
    return []
  }
  const { shownWhenCorrectedAfterDeadline } = linkedRow.linking
  const fields = columnsGivenDifferently(linkedRow)
    .filter((field) => shownWhenCorrectedAfterDeadline.includes(field))
    .map((field) => ({ field }))
  return fields.length === 0
    ? []
    : [
        {
          wasteRecordType,
          rowId: linkedRow.rowId,
          previousYearRowId: linkedRow.previousYearLink.link.rowId,
          fields
        }
      ]
}
