import { VALIDATION_CODE } from '#common/enums/validation.js'
import { isBeforeCorrectionDeadline } from '#domain/summary-logs/correction-deadline.js'
import { isYes } from '#domain/summary-logs/table-schemas/shared/answers.js'
import { isFilled } from '#domain/summary-logs/table-schemas/validation-pipeline.js'

import {
  enteredValueOf,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {LinkedRowCheck} from './index.js' */

/** @type {LinkedRowCheck} */
export const receivedButRefused = (linkedRow) => {
  const { rowObject, previousYearLink, linking, options } = linkedRow
  if (!linking.receivedOverseas) {
    return []
  }
  const { dateField, refusedField } = linking.receivedOverseas
  if (
    !isFilled(rowObject[dateField]) ||
    !isYes(rowObject[refusedField]) ||
    !isYes(previousYearLink.previousYear[refusedField])
  ) {
    return []
  }
  const errorCode = isBeforeCorrectionDeadline(
    previousYearLink.link.year,
    options,
    options.createdAt
  )
    ? VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED
    : VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED_CLOSED
  return [
    toPreviousYearLinkIssue({
      errorCode,
      field: dateField,
      linkedRow,
      enteredValue: enteredValueOf(linkedRow, dateField),
      previousYearRowId: previousYearLink.link.rowId
    })
  ]
}
