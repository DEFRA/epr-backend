import { VALIDATION_CODE } from '#common/enums/validation.js'
import { LINKED_COLUMN_CHECK } from '#domain/summary-logs/linked-row.js'
import { STANDING } from '#organisation-read-model/index.js'
import { CADENCE_BY_KIND } from '#reports/domain/cadence.js'
import { reportedPeriodForDate } from '#reports/domain/period-for-date.js'

import { toPreviousYearLinkIssue } from '../previous-year-link-issue.js'

/** @import {Year} from '#common/helpers/dates/year.js' */
/** @import {PeriodRef} from '#reports/domain/period-key.js' */
/** @import {SummaryLogValidationOptions} from '#domain/summary-logs/table-schemas/validation-pipeline.js' */
/** @import {ComparedLinkedRow} from '../index.js' */
/** @import {LinkedRowRule} from './index.js' */

/**
 * Each refused or stopped column only the linked row records, with where the
 * row has it and the previous year row's date of export.
 *
 * @param {ComparedLinkedRow} linkedRow
 * @returns {Array<{ field: string, index: number, previousYearDateOfExport: unknown }>}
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
 * The previous year's report that counts the refused or stopped tonnage: the
 * one for the period of the date of export. None when that date is not in the
 * previous year, as that year's report is not the one to resubmit.
 *
 * @param {unknown} dateOfExport
 * @param {Year} previousYear
 * @param {Pick<SummaryLogValidationOptions, 'registeredOnly'>} options
 * @returns {{ affectedReport?: PeriodRef }}
 */
const affectedReportOf = (dateOfExport, previousYear, { registeredOnly }) => {
  const cadence =
    CADENCE_BY_KIND[
      registeredOnly ? STANDING.REGISTERED_ONLY : STANDING.ACCREDITED
    ]
  const period = reportedPeriodForDate(dateOfExport, cadence)
  return period?.year === previousYear
    ? { affectedReport: { ...period, cadence } }
    : {}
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
        ...affectedReportOf(
          previousYearDateOfExport,
          previousYearLink.link.year,
          options
        )
      })
  )
}
