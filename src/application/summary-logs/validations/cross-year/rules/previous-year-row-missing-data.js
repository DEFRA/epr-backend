import { VALIDATION_CODE } from '#common/enums/validation.js'
import {
  columnsMissingOnPreviousYearRow,
  LINKED_COLUMN_CHECK
} from '#domain/summary-logs/linked-row.js'

import {
  valueEnteredOnLinkedRow,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'
import { isExportedWithoutDateOnPreviousYearRow } from './previous-year-row-exported-without-date.js'

/** @import {ComparedLinkedRow} from '../index.js' */
/** @import {LinkedRowRule} from './index.js' */

/**
 * The columns the previous year's row should hold by now but leaves blank,
 * other than a date of export the exported-without-date rule reports, and the
 * columns that belong on it but only the linked row gives.
 *
 * @param {ComparedLinkedRow} linkedRow
 * @returns {readonly string[]}
 */
const blankOnPreviousYearRow = (linkedRow) => {
  const { linking, previousYearLink, comparisonByColumn } = linkedRow
  return [
    ...columnsMissingOnPreviousYearRow(
      previousYearLink.previousYear,
      linking.requiredOnPreviousYearRow
    ).filter(
      (field) => !isExportedWithoutDateOnPreviousYearRow(linkedRow, field)
    ),
    ...[...comparisonByColumn]
      .filter(
        ([, { check }]) =>
          check === LINKED_COLUMN_CHECK.MISSING_ON_PREVIOUS_YEAR_ROW
      )
      .map(([field]) => field)
  ]
}

/**
 * Until the previous year can no longer be corrected, every column its row
 * should already hold but leaves blank, and every column that belongs on it
 * but only the linked row gives, is rejected on that column's cell.
 *
 * @type {LinkedRowRule}
 */
export const previousYearRowMissingData = (linkedRow) => {
  const { correctionDeadline } = linkedRow
  if (!correctionDeadline.isStillCorrectable) {
    return []
  }
  return blankOnPreviousYearRow(linkedRow).map((field) =>
    toPreviousYearLinkIssue({
      deadline: correctionDeadline.lastCorrectionDay,
      enteredValue: valueEnteredOnLinkedRow(linkedRow, field),
      errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
      field,
      linkedRow
    })
  )
}
