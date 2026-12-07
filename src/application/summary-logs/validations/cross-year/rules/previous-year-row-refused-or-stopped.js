import { VALIDATION_CODE } from '#common/enums/validation.js'
import {
  isStillCorrectable,
  lastCorrectionDay
} from '#domain/summary-logs/correction-deadline.js'
import { LINKED_COLUMN_CHECK } from '#domain/summary-logs/linked-row.js'

import { toPreviousYearLinkIssue } from '../previous-year-link-issue.js'

/** @import {FoundLinkedRow} from '../index.js' */
/** @import {LinkedRowCheck} from './index.js' */

/**
 * Each refused or stopped column only the linked row records, with where the
 * row has it.
 *
 * @param {FoundLinkedRow} linkedRow
 * @returns {Array<[string, number]>}
 */
const refusedOrStoppedOnlyOnLinkedRow = ({
  columnComparisons,
  issueLocation
}) =>
  [...issueLocation.headerToIndexMap].filter(
    ([column]) =>
      columnComparisons.get(column)?.check ===
      LINKED_COLUMN_CHECK.REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW
  )

/**
 * Refused and stopped tonnage is reported by the date of export, so until the
 * previous year can no longer be corrected, a refusal or stop recorded only on
 * the linked row, for a load that year's row has as exported, is recorded
 * there instead.
 *
 * @type {LinkedRowCheck}
 */
export const previousYearRowRefusedOrStopped = (linkedRow) => {
  const { previousYearLink, options } = linkedRow
  const previousYear = previousYearLink.link.year
  if (!isStillCorrectable(previousYear, options, options.createdAt)) {
    return []
  }
  const deadline = lastCorrectionDay(previousYear, options)
  return refusedOrStoppedOnlyOnLinkedRow(linkedRow).map(([field, index]) =>
    toPreviousYearLinkIssue({
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED,
      field,
      linkedRow,
      enteredValue: previousYearLink.entered[index],
      deadline
    })
  )
}
