import { VALIDATION_CODE } from '#common/enums/validation.js'
import { isYes } from '#domain/summary-logs/table-schemas/shared/answers.js'
import { isFilled } from '#domain/summary-logs/table-schemas/validation-pipeline.js'

import {
  valueEnteredOnLinkedRow,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {LinkedRowRule} from './index.js' */

/** @type {LinkedRowRule} */
export const previousYearRowAlreadyRefused = (linkedRow) => {
  const { rowObject, previousYearLink, linking, correctionDeadline } = linkedRow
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
  const errorCode = correctionDeadline.isStillCorrectable
    ? VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED
    : VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED_CLOSED
  return [
    toPreviousYearLinkIssue({
      errorCode,
      field: dateField,
      linkedRow,
      enteredValue: valueEnteredOnLinkedRow(linkedRow, dateField)
    })
  ]
}
