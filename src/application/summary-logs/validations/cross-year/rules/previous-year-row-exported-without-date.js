import { VALIDATION_CODE } from '#common/enums/validation.js'
import { columnsMissingOnPreviousYearRow } from '#domain/summary-logs/linked-row.js'
import { isAnswered } from '#domain/summary-logs/table-schemas/shared/answers.js'

import {
  valueEnteredOnLinkedRow,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {ComparedLinkedRow} from '../index.js' */
/** @import {LinkedRowRule} from './index.js' */

/**
 * Whether the previous year's row has a tonnage exported but leaves the date of
 * export blank, and the linked row gives the date.
 *
 * @param {ComparedLinkedRow} linkedRow
 * @param {string} field
 * @returns {boolean}
 */
export const isExportedWithoutDateOnPreviousYearRow = (
  { linking, previousYearLink, comparisonByColumn },
  field
) =>
  linking.exported?.dateField === field &&
  isAnswered(previousYearLink.previousYear[linking.exported.tonnageField]) &&
  columnsMissingOnPreviousYearRow(
    previousYearLink.previousYear,
    linking.requiredOnPreviousYearRow
  ).includes(field) &&
  isAnswered(comparisonByColumn.get(field)?.entered)

/**
 * That year's log refuses a later date of export, so until the previous year
 * can no longer be corrected, the fix may be to add the date there or to
 * remove the tonnage there instead.
 *
 * @type {LinkedRowRule}
 */
export const previousYearRowExportedWithoutDate = (linkedRow) => {
  const { linking, correctionDeadline } = linkedRow
  const dateField = linking.exported?.dateField
  if (
    dateField === undefined ||
    !isExportedWithoutDateOnPreviousYearRow(linkedRow, dateField) ||
    !correctionDeadline.isStillCorrectable
  ) {
    return []
  }
  return [
    toPreviousYearLinkIssue({
      deadline: correctionDeadline.lastCorrectionDay,
      enteredValue: valueEnteredOnLinkedRow(linkedRow, dateField),
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_EXPORTED_WITHOUT_DATE,
      field: dateField,
      linkedRow
    })
  ]
}
