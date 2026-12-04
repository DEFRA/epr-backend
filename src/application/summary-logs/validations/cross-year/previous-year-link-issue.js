import {
  VALIDATION_CATEGORY,
  VALIDATION_CODE,
  VALIDATION_SEVERITY
} from '#common/enums/validation.js'
import { previousYear } from '#common/helpers/dates/year.js'

import { buildCellLocation } from '../data-syntax.js'

/** @import {CalendarDate} from '#common/helpers/date-formatter.js' */
/** @import {ValidationIssue} from '#common/validation/validation-issues.js' */
/** @import {LinkedRow} from './index.js' */
/** @import {FoundPreviousYearLink, PreviousYearLink} from '../../fill-in-linked-rows.js' */

/**
 * @param {{
 *   errorCode: string,
 *   field: string,
 *   linkedRow: Pick<LinkedRow<PreviousYearLink>, 'rowId' | 'options' | 'issueLocation'>,
 *   enteredValue: unknown,
 *   previousYearRowId?: string,
 *   alreadyLinkedRowId?: string,
 *   deadline?: CalendarDate
 * }} params
 * @returns {ValidationIssue}
 */
export const toPreviousYearLinkIssue = ({
  errorCode,
  field,
  linkedRow,
  enteredValue,
  previousYearRowId,
  alreadyLinkedRowId,
  deadline
}) => {
  const { headerToIndexMap, tableName, rowNumber, location } =
    linkedRow.issueLocation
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
      ...(previousYearRowId && { previousYearRowId }),
      ...(alreadyLinkedRowId && { alreadyLinkedRowId }),
      ...(deadline && { deadline })
    }
  }
}

/**
 * What the operator entered in the cell, not the previous year's value fill-in
 * put there.
 *
 * @param {Pick<LinkedRow<FoundPreviousYearLink>, 'rowObject' | 'previousYearLink' | 'linking'>} linkedRow
 * @param {string} field
 * @returns {unknown}
 */
export const enteredValueOf = (
  { rowObject, previousYearLink, linking },
  field
) =>
  field === linking.previousYearRowIdField ||
  previousYearLink.link.suppliedFields.includes(field)
    ? rowObject[field]
    : null
