import { VALIDATION_CODE } from '#common/enums/validation.js'

import {
  valueEnteredOnLinkedRow,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {LinkedRowRule} from './index.js' */

/** @type {LinkedRowRule} */
export const previousYearRowAlreadyLinked = (linkedRow) => {
  const { rowHoldingTheLink, issueLocation, linking } = linkedRow
  if (
    rowHoldingTheLink === undefined ||
    rowHoldingTheLink.rowNumber === issueLocation.rowNumber
  ) {
    return []
  }
  const field = linking.previousYearRowIdField
  return [
    toPreviousYearLinkIssue({
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_ALREADY_LINKED,
      field,
      linkedRow,
      enteredValue: valueEnteredOnLinkedRow(linkedRow, field),
      alreadyLinkedRowId: rowHoldingTheLink.rowId
    })
  ]
}
