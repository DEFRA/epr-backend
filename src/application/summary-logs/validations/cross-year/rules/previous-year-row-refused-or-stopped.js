import { VALIDATION_CODE } from '#common/enums/validation.js'
import { LINKED_COLUMN_CHECK } from '#domain/summary-logs/linked-row.js'

import { toPreviousYearLinkIssue } from '../previous-year-link-issue.js'

/** @import {ComparedLinkedRow} from '../index.js' */
/** @import {LinkedRowRule} from './index.js' */

/**
 * Each refused or stopped column only the linked row records, with where the
 * row has it.
 *
 * @param {ComparedLinkedRow} linkedRow
 * @returns {Array<[string, number]>}
 */
const refusedOrStoppedOnlyOnLinkedRow = ({
  comparisonByColumn,
  issueLocation
}) =>
  [...issueLocation.headerToIndexMap].filter(
    ([column]) =>
      comparisonByColumn.get(column)?.check ===
      LINKED_COLUMN_CHECK.REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW
  )

/**
 * Refused and stopped tonnage is reported by the date of export, so until the
 * previous year can no longer be corrected, a refusal or stop recorded only on
 * the linked row, for a load that year's row has as exported, is recorded
 * there instead.
 *
 * @type {LinkedRowRule}
 */
export const previousYearRowRefusedOrStopped = (linkedRow) => {
  const { previousYearLink, correctionDeadline } = linkedRow
  if (!correctionDeadline.isStillCorrectable) {
    return []
  }
  return refusedOrStoppedOnlyOnLinkedRow(linkedRow).map(([field, index]) =>
    toPreviousYearLinkIssue({
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED,
      field,
      linkedRow,
      enteredValue: previousYearLink.entered[index],
      deadline: correctionDeadline.lastCorrectionDay
    })
  )
}
