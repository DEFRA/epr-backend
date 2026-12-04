import { VALIDATION_CODE } from '#common/enums/validation.js'

import { toPreviousYearLinkIssue } from '../previous-year-link-issue.js'
import { isStillCorrectable, lastCorrectionDayOf } from './correction-window.js'

/** @import {LinkedRowCheck} from './index.js' */

/**
 * Until the previous year can no longer be corrected, every column its row
 * should already hold but leaves blank is rejected on that column's cell.
 *
 * @type {LinkedRowCheck}
 */
export const previousYearRowMissingData = (linkedRow) => {
  if (!isStillCorrectable(linkedRow)) {
    return []
  }
  const { linking, previousYearLink } = linkedRow
  const { previousYear } = previousYearLink
  const deadline = lastCorrectionDayOf(linkedRow)
  return linking.missingFieldsOf(previousYear).map((field) =>
    toPreviousYearLinkIssue({
      deadline,
      enteredValue: previousYear[field] ?? null,
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
      field,
      linkedRow
    })
  )
}
