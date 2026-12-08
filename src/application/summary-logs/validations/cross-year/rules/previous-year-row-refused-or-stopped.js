import { VALIDATION_CODE } from '#common/enums/validation.js'
import { LINKED_COLUMN_CHECK } from '#domain/summary-logs/linked-row.js'
import { STANDING } from '#organisation-read-model/index.js'
import { CADENCE_BY_KIND } from '#reports/domain/cadence.js'
import { periodForDate } from '#reports/domain/period-for-date.js'

import { toPreviousYearLinkIssue } from '../previous-year-link-issue.js'

/** @import {PeriodRef} from '#reports/domain/period-key.js' */
/** @import {SummaryLogValidationOptions} from '#domain/summary-logs/table-schemas/validation-pipeline.js' */
/** @import {ComparedLinkedRow} from '../index.js' */
/** @import {LinkedRowRule} from './index.js' */

/**
 * Each refused or stopped column only the linked row records, with where the
 * row has it and the previous year row's date of export.
 *
 * @param {ComparedLinkedRow} linkedRow
 * @returns {Array<{ field: string, index: number, previousYearDateOfExport: string }>}
 */
const refusedOrStoppedOnlyOnLinkedRow = ({
  comparisonByColumn,
  issueLocation
}) =>
  [...issueLocation.headerToIndexMap].flatMap(([field, index]) => {
    const comparison = comparisonByColumn.get(field)
    return comparison?.check ===
      LINKED_COLUMN_CHECK.REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW
      ? [
          {
            field,
            index,
            previousYearDateOfExport: comparison.previousYearDateOfExport
          }
        ]
      : []
  })

/**
 * The report that counts refused and stopped tonnage: the one for the period
 * of the date of export.
 *
 * @param {string} dateOfExport
 * @param {Pick<SummaryLogValidationOptions, 'registeredOnly'>} options
 * @returns {PeriodRef}
 */
const affectedReportOf = (dateOfExport, { registeredOnly }) => {
  const cadence =
    CADENCE_BY_KIND[
      registeredOnly ? STANDING.REGISTERED_ONLY : STANDING.ACCREDITED
    ]
  return { ...periodForDate(dateOfExport, cadence), cadence }
}

/**
 * Refused and stopped tonnage is reported by the date of export, so until the
 * previous year can no longer be corrected, a refusal or stop recorded only on
 * the linked row, for a load that year's row has as exported, is recorded
 * there instead.
 *
 * @type {LinkedRowRule}
 */
export const previousYearRowRefusedOrStopped = (linkedRow) => {
  const { previousYearLink, correctionDeadline, options } = linkedRow
  if (!correctionDeadline.isStillCorrectable) {
    return []
  }
  return refusedOrStoppedOnlyOnLinkedRow(linkedRow).map(
    ({ field, index, previousYearDateOfExport }) =>
      toPreviousYearLinkIssue({
        errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED,
        field,
        linkedRow,
        enteredValue: previousYearLink.entered[index],
        deadline: correctionDeadline.lastCorrectionDay,
        affectedReport: affectedReportOf(previousYearDateOfExport, options)
      })
  )
}
