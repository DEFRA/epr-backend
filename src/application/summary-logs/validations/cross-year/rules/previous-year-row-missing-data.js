import { VALIDATION_CODE } from '#common/enums/validation.js'
import {
  isStillCorrectable,
  lastCorrectionDay
} from '#domain/summary-logs/correction-deadline.js'
import { LINKED_COLUMN_CHECK } from '#domain/summary-logs/linked-row.js'

import {
  enteredValueOf,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'
import { isExportedWithoutDateOnPreviousYearRow } from './previous-year-row-exported-without-date.js'

/** @import {FoundLinkedRow} from '../index.js' */
/** @import {LinkedRowCheck} from './index.js' */

/**
 * The columns the previous year's row should hold by now but leaves blank,
 * other than a date of export the exported-without-date rule reports.
 *
 * @param {FoundLinkedRow} linkedRow
 * @returns {readonly { field: string, enteredValue: unknown }[]}
 */
const blankOnPreviousYearRow = (linkedRow) =>
  linkedRow.linking
    .missingFieldsOf(linkedRow.previousYearLink.previousYear)
    .filter(
      (field) => !isExportedWithoutDateOnPreviousYearRow(linkedRow, field)
    )
    .map((field) => ({ field, enteredValue: enteredValueOf(linkedRow, field) }))

/**
 * The columns that belong on the previous year's row but only the linked row
 * gives.
 *
 * @param {FoundLinkedRow} linkedRow
 * @returns {readonly { field: string, enteredValue: unknown }[]}
 */
const givenOnlyOnLinkedRow = ({
  columnComparisons,
  issueLocation,
  previousYearLink
}) =>
  [...issueLocation.headerToIndexMap]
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
  return [
    ...blankOnPreviousYearRow(linkedRow),
    ...givenOnlyOnLinkedRow(linkedRow)
  ].map(({ field, enteredValue }) =>
    toPreviousYearLinkIssue({
      deadline,
      enteredValue,
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
      field,
      linkedRow
    })
  )
}
