import { VALIDATION_CODE } from '#common/enums/validation.js'
import { isYes } from '#domain/summary-logs/table-schemas/shared/answers.js'
import { isFilled } from '#domain/summary-logs/table-schemas/validation-pipeline.js'

import {
  enteredValueOf,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'
import { isStillCorrectable } from './correction-window.js'

/** @import {LinkedRowCheck} from './index.js' */

/** @type {LinkedRowCheck} */
export const receivedButRefused = (linkedRow) => {
  const { rowObject, previousYearLink, linking } = linkedRow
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
  const errorCode = isStillCorrectable(linkedRow)
    ? VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED
    : VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED_CLOSED
  return [
    toPreviousYearLinkIssue({
      errorCode,
      field: dateField,
      linkedRow,
      enteredValue: enteredValueOf(linkedRow, dateField)
    })
  ]
}
