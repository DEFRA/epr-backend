import { VALIDATION_CODE } from '#common/enums/validation.js'
import {
  isStillCorrectable,
  lastCorrectionDay
} from '#domain/summary-logs/correction-deadline.js'

import {
  enteredValueOf,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {LinkedRowCheck} from './index.js' */

/**
 * Until the previous year can no longer be corrected, every column its row
 * should already hold but leaves blank is rejected on that column's cell.
 *
 * @type {LinkedRowCheck}
 */
export const previousYearRowMissingData = (linkedRow) => {
  const { linking, options, previousYearLink } = linkedRow
  const { link, previousYear } = previousYearLink
  if (!isStillCorrectable(link.year, options, options.createdAt)) {
    return []
  }
  const deadline = lastCorrectionDay(link.year, options)
  return linking.missingFieldsOf(previousYear).map((field) =>
    toPreviousYearLinkIssue({
      deadline,
      enteredValue: enteredValueOf(linkedRow, field),
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
      field,
      linkedRow
    })
  )
}
