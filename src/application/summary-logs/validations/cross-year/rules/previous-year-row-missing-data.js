import { VALIDATION_CODE } from '#common/enums/validation.js'
import { columnsMissingOnPreviousYearRow } from '#domain/summary-logs/linked-row.js'

import {
  valueEnteredOnLinkedRow,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {LinkedRowRule} from './index.js' */

/**
 * Until the previous year can no longer be corrected, every column its row
 * should already hold but leaves blank is rejected on that column's cell.
 *
 * @type {LinkedRowRule}
 */
export const previousYearRowMissingData = (linkedRow) => {
  const { linking, previousYearLink, correctionDeadline } = linkedRow
  if (!correctionDeadline.isStillCorrectable) {
    return []
  }
  return columnsMissingOnPreviousYearRow(
    previousYearLink.previousYear,
    linking.requiredOnPreviousYearRow
  ).map((field) =>
    toPreviousYearLinkIssue({
      deadline: correctionDeadline.lastCorrectionDay,
      enteredValue: valueEnteredOnLinkedRow(linkedRow, field),
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
      field,
      linkedRow
    })
  )
}
