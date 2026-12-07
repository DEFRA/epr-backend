import { VALIDATION_CODE } from '#common/enums/validation.js'
import {
  isStillCorrectable,
  lastCorrectionDay
} from '#domain/summary-logs/correction-deadline.js'
import { PREVIOUS_YEAR_COMPARISON } from '#domain/summary-logs/linked-row.js'

import {
  enteredValueOf,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {FoundLinkedRow} from '../index.js' */
/** @import {LinkedRowCheck} from './index.js' */

/**
 * @param {FoundLinkedRow} linkedRow
 * @returns {readonly { field: string, enteredValue: unknown }[]}
 */
const blankOnPreviousYearRow = (linkedRow) => {
  const { linking, previousYearLink, columnComparisons, issueLocation } =
    linkedRow
  return [
    ...linking.missingFieldsOf(previousYearLink.previousYear).map((field) => ({
      field,
      enteredValue: enteredValueOf(linkedRow, field)
    })),
    ...[...issueLocation.headerToIndexMap]
      .filter(
        ([field]) =>
          linking.belongsOnPreviousYearRow.includes(field) &&
          columnComparisons.get(field)?.comparison ===
            PREVIOUS_YEAR_COMPARISON.ADDED
      )
      .map(([field, index]) => ({
        field,
        // As typed: fill-in has put the previous year's blank in this column
        enteredValue: previousYearLink.entered[index]
      }))
  ]
}

/**
 * Until the previous year can no longer be corrected, every column its row
 * should already hold but leaves blank, and every column that belongs on it
 * but only the linked row gives, is rejected on that column's cell.
 *
 * @type {LinkedRowCheck}
 */
export const previousYearRowMissingData = (linkedRow) => {
  const { options, previousYearLink } = linkedRow
  const { link } = previousYearLink
  if (!isStillCorrectable(link.year, options, options.createdAt)) {
    return []
  }
  const deadline = lastCorrectionDay(link.year, options)
  return blankOnPreviousYearRow(linkedRow).map(({ field, enteredValue }) =>
    toPreviousYearLinkIssue({
      deadline,
      enteredValue,
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
      field,
      linkedRow
    })
  )
}
