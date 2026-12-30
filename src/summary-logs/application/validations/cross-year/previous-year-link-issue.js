import {
  VALIDATION_CATEGORY,
  VALIDATION_CODE,
  VALIDATION_SEVERITY
} from '#common/enums/validation.js'
import { previousYear } from '#common/helpers/dates/year.js'
import {
  enteredOnLinkedRow,
  PREVIOUS_YEAR_LINK_STATUS
} from '#summary-logs/domain/linked-row.js'

import { buildCellLocation } from '../data-syntax.js'

/** @import {CalendarDate} from '#common/helpers/date-formatter.js' */
/** @import {PeriodRef} from '#reports/index.js' */
/** @import {ValidationIssue} from '#common/validation/validation-issues.js' */
/** @import {ComparedLinkedRow, LinkedRow} from './index.js' */
/** @import {PreviousYearLink} from '../../fill-in-linked-rows.js' */

/**
 * @param {{
 *   deadline?: CalendarDate,
 *   enteredValue: unknown,
 *   errorCode: string,
 *   field: string,
 *   alreadyLinkedRowId?: string,
 *   affectedReport?: PeriodRef,
 *   linkedRow: Pick<LinkedRow<PreviousYearLink>, 'issueLocation' | 'options' | 'previousYearLink' | 'rowId'>
 * }} params
 * @returns {ValidationIssue}
 */
export const toPreviousYearLinkIssue = ({
  deadline,
  enteredValue,
  errorCode,
  field,
  alreadyLinkedRowId,
  affectedReport,
  linkedRow
}) => {
  const { headerToIndexMap, location, rowNumber, tableName } =
    linkedRow.issueLocation
  const { previousYearLink } = linkedRow
  return {
    category: VALIDATION_CATEGORY.BUSINESS,
    severity: VALIDATION_SEVERITY.FATAL,
    message: `Previous year link ${errorCode} in column '${field}'`,
    code: VALIDATION_CODE.PREVIOUS_YEAR_LINK,
    context: {
      location: buildCellLocation({
        tableName,
        rowNumber,
        rowId: linkedRow.rowId,
        fieldName: field,
        colIndex: headerToIndexMap.get(field),
        location
      }),
      actual: enteredValue,
      expected: previousYear(linkedRow.options.summaryLogYear),
      errorCode,
      previousYear: previousYear(linkedRow.options.summaryLogYear),
      ...(previousYearLink.status === PREVIOUS_YEAR_LINK_STATUS.FOUND && {
        previousYearRowId: previousYearLink.link.rowId
      }),
      ...(alreadyLinkedRowId && { alreadyLinkedRowId }),
      ...(deadline && { deadline }),
      ...(affectedReport && { affectedReport })
    }
  }
}

/**
 * What the linked row's cell holds as uploaded, before fill-in.
 *
 * @param {Pick<ComparedLinkedRow, 'enteredValues' | 'linking'>} linkedRow
 * @param {string} field
 * @returns {unknown}
 */
export const valueEnteredOnLinkedRow = ({ enteredValues, linking }, field) =>
  enteredOnLinkedRow(linking, field, enteredValues[field])
