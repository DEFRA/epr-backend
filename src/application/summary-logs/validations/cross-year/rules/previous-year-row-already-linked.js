import { VALIDATION_CODE } from '#common/enums/validation.js'

import {
  enteredValueOf,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {LinkedRowCheck} from './index.js' */

/** @type {LinkedRowCheck} */
export const previousYearRowAlreadyLinked = (linkedRow) => {
  const { alreadyLinkedRow, issueLocation, linking } = linkedRow
  if (
    alreadyLinkedRow === undefined ||
    alreadyLinkedRow.rowNumber === issueLocation.rowNumber
  ) {
    return []
  }
  const field = linking.previousYearRowIdField
  return [
    toPreviousYearLinkIssue({
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_ALREADY_LINKED,
      field,
      linkedRow,
      enteredValue: enteredValueOf(linkedRow, field),
      alreadyLinkedRowId: alreadyLinkedRow.rowId
    })
  ]
}
