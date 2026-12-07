import { VALIDATION_CODE } from '#common/enums/validation.js'
import {
  isStillCorrectable,
  lastCorrectionDay
} from '#domain/summary-logs/correction-deadline.js'
import { isAnswered } from '#domain/summary-logs/table-schemas/shared/answers.js'

import {
  enteredValueOf,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {FoundLinkedRow} from '../index.js' */
/** @import {LinkedRowCheck} from './index.js' */

/**
 * Whether the previous year's row has a tonnage exported but leaves the date of
 * export blank, and the linked row gives the date.
 *
 * @param {FoundLinkedRow} linkedRow
 * @param {string} field
 * @returns {boolean}
 */
export const isExportedWithoutDateOnPreviousYearRow = (
  { linking, previousYearLink, columnComparisons },
  field
) =>
  linking.exported?.dateField === field &&
  isAnswered(previousYearLink.previousYear[linking.exported.tonnageField]) &&
  linking.missingFieldsOf(previousYearLink.previousYear).includes(field) &&
  isAnswered(columnComparisons.get(field)?.entered)

/**
 * That year's log refuses a later date of export, so until the previous year
 * can no longer be corrected, the fix may be to add the date there or to
 * remove the tonnage there instead.
 *
 * @type {LinkedRowCheck}
 */
export const previousYearRowExportedWithoutDate = (linkedRow) => {
  const { linking, options, previousYearLink } = linkedRow
  const previousYear = previousYearLink.link.year
  const dateField = linking.exported?.dateField
  if (
    dateField === undefined ||
    !isExportedWithoutDateOnPreviousYearRow(linkedRow, dateField) ||
    !isStillCorrectable(previousYear, options, options.createdAt)
  ) {
    return []
  }
  return [
    toPreviousYearLinkIssue({
      deadline: lastCorrectionDay(previousYear, options),
      enteredValue: enteredValueOf(linkedRow, dateField),
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_EXPORTED_WITHOUT_DATE,
      field: dateField,
      linkedRow
    })
  ]
}
