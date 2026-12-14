import { VALIDATION_CODE } from '#common/enums/validation.js'
import { COMPLETE_CONDITION } from '#domain/summary-logs/linked-row.js'

import {
  valueEnteredOnLinkedRow,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {ValidationCode} from '#common/enums/validation.js' */
/** @import {CompleteCondition} from '#domain/summary-logs/linked-row.js' */
/** @import {LinkedRowRule} from './index.js' */

/** @type {Readonly<Record<CompleteCondition, ValidationCode>>} */
const ERROR_CODE_BY_CONDITION = Object.freeze({
  [COMPLETE_CONDITION.RECEIVED_BY_OSR]:
    VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR,
  [COMPLETE_CONDITION.REPATRIATED]:
    VALIDATION_CODE.PREVIOUS_YEAR_ROW_REPATRIATED
})

/** @type {LinkedRowRule} */
export const previousYearRowComplete = (linkedRow) =>
  linkedRow.completeConditionsMet.map(({ condition, reportedOn }) =>
    toPreviousYearLinkIssue({
      enteredValue: valueEnteredOnLinkedRow(linkedRow, reportedOn),
      errorCode: ERROR_CODE_BY_CONDITION[condition],
      field: reportedOn,
      linkedRow
    })
  )
