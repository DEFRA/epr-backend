import { VALIDATION_CODE } from '#common/enums/validation.js'
import {
  isStillCorrectable,
  lastCorrectionDay
} from '#domain/summary-logs/correction-deadline.js'
import { LINKED_COLUMN_CHECK } from '#domain/summary-logs/linked-row.js'
import { isAnswered } from '#domain/summary-logs/table-schemas/shared/answers.js'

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
          columnComparisons.get(field)?.check ===
          LINKED_COLUMN_CHECK.MISSING_ON_PREVIOUS_YEAR_ROW
      )
      .map(([field, index]) => ({
        field,
        // As typed: fill-in has put the previous year's blank in this column
        enteredValue: previousYearLink.entered[index]
      }))
  ]
}

/**
 * That year's log refuses a later date of export, so the fix may be to remove
 * the tonnage there instead.
 *
 * @param {FoundLinkedRow} linkedRow
 * @param {string} field
 * @returns {boolean}
 */
const isTonnageInPreviousYearDatedOnLinkedRow = (
  { linking, previousYearLink, columnComparisons },
  field
) =>
  linking.exported?.dateField === field &&
  isAnswered(previousYearLink.previousYear[linking.exported.tonnageField]) &&
  isAnswered(columnComparisons.get(field)?.entered)

/**
 * @param {FoundLinkedRow} linkedRow
 * @param {string} field
 * @returns {string}
 */
const errorCodeOf = (linkedRow, field) => {
  if (isTonnageInPreviousYearDatedOnLinkedRow(linkedRow, field)) {
    return VALIDATION_CODE.PREVIOUS_YEAR_ROW_EXPORTED_WITHOUT_DATE
  }
  return linkedRow.linking.answeredLaterOnLinkedRow.includes(field)
    ? VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED
    : VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA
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
      errorCode: errorCodeOf(linkedRow, field),
      field,
      linkedRow
    })
  )
}
