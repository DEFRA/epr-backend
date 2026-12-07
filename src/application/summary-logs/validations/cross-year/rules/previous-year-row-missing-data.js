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

/** @import {ValidationCode} from '#common/enums/validation.js' */
/** @import {LinkedColumnCheck} from '#domain/summary-logs/linked-row.js' */
/** @import {FoundLinkedRow} from '../index.js' */
/** @import {LinkedRowCheck} from './index.js' */

/** @type {ReadonlyMap<LinkedColumnCheck, ValidationCode>} */
const ERROR_CODE_BY_CHECK = new Map([
  [
    LINKED_COLUMN_CHECK.MISSING_ON_PREVIOUS_YEAR_ROW,
    VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA
  ],
  [
    LINKED_COLUMN_CHECK.REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW,
    VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED
  ]
])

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
 * @returns {readonly { field: string, enteredValue: unknown, errorCode: ValidationCode }[]}
 */
const blankOnPreviousYearRow = (linkedRow) => {
  const { linking, previousYearLink, columnComparisons, issueLocation } =
    linkedRow
  return [
    ...linking.missingFieldsOf(previousYearLink.previousYear).map((field) => ({
      field,
      enteredValue: enteredValueOf(linkedRow, field),
      errorCode: isTonnageInPreviousYearDatedOnLinkedRow(linkedRow, field)
        ? VALIDATION_CODE.PREVIOUS_YEAR_ROW_EXPORTED_WITHOUT_DATE
        : VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA
    })),
    ...[...issueLocation.headerToIndexMap].flatMap(([field, index]) => {
      const check = columnComparisons.get(field)?.check
      const errorCode =
        check === undefined ? undefined : ERROR_CODE_BY_CHECK.get(check)
      return errorCode === undefined
        ? []
        : [
            {
              field,
              // As typed: fill-in has put the previous year's blank in this column
              enteredValue: previousYearLink.entered[index],
              errorCode
            }
          ]
    })
  ]
}

/**
 * Until the previous year can no longer be corrected, every column its row
 * should already hold but leaves blank, every column that belongs on it but
 * only the linked row gives, and every refusal or stop of a load it has as
 * exported, is rejected on that column's cell.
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
  return blankOnPreviousYearRow(linkedRow).map(
    ({ field, enteredValue, errorCode }) =>
      toPreviousYearLinkIssue({
        deadline,
        enteredValue,
        errorCode,
        field,
        linkedRow
      })
  )
}
