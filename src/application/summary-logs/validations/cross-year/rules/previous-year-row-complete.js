import { VALIDATION_CODE } from '#common/enums/validation.js'
import { PREVIOUS_YEAR_ROW_COMPLETION } from '#domain/summary-logs/linked-row.js'

import {
  enteredValueOf,
  toPreviousYearLinkIssue
} from '../previous-year-link-issue.js'

/** @import {LinkedRowCheck} from './index.js' */

const COMPLETION_ERROR_CODES = Object.freeze({
  [PREVIOUS_YEAR_ROW_COMPLETION.RECEIVED_BY_OSR]:
    VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR,
  [PREVIOUS_YEAR_ROW_COMPLETION.REPATRIATED]:
    VALIDATION_CODE.PREVIOUS_YEAR_ROW_REPATRIATED
})

/** @type {LinkedRowCheck} */
export const previousYearRowComplete = (linkedRow) =>
  linkedRow.completions.map(({ completion, field }) =>
    toPreviousYearLinkIssue({
      errorCode: COMPLETION_ERROR_CODES[completion],
      field,
      linkedRow,
      enteredValue: enteredValueOf(linkedRow, field),
      previousYearRowId: linkedRow.previousYearLink.link.rowId
    })
  )
