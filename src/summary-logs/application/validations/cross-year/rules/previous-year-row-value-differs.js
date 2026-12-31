import { VALIDATION_CODE } from '#common/enums/validation.js'
import { LINKED_COLUMN_CHECK } from '#summary-logs/domain/linked-row.js'

import {
  valueEnteredOnLinkedRow,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {ComparedLinkedRow} from '../index.js' */
/** @import {LinkedRowRule} from './index.js' */

/**
 * @param {ComparedLinkedRow} linkedRow
 * @returns {readonly string[]}
 */
export const columnsGivenDifferently = ({ comparisonByColumn }) =>
  [...comparisonByColumn]
    .filter(([, { check }]) => check === LINKED_COLUMN_CHECK.VALUE_DIFFERS)
    .map(([column]) => column)

/**
 * While the previous year can still be corrected, a change to its row is made
 * there, not on the linked row.
 *
 * @type {LinkedRowRule}
 */
export const previousYearRowValueDiffers = (linkedRow) => {
  const { correctionDeadline } = linkedRow
  if (!correctionDeadline.isStillCorrectable) {
    return []
  }
  return columnsGivenDifferently(linkedRow).map((field) =>
    toPreviousYearLinkIssue({
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS,
      field,
      linkedRow,
      enteredValue: valueEnteredOnLinkedRow(linkedRow, field),
      deadline: correctionDeadline.lastCorrectionDay
    })
  )
}
