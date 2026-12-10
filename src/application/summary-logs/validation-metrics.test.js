import { describe, it, expect } from 'vitest'
import {
  VALIDATION_CATEGORY,
  VALIDATION_CODE,
  VALIDATION_SEVERITY
} from '#common/enums/validation.js'

import { rejectedLinkedRowCountByErrorCode } from './validation-metrics.js'

/** @import {ValidationIssue} from '#common/validation/validation-issues.js' */

const TABLE = 'RECEIVED_LOADS_FOR_EXPORT'
const LINKED_ROW = { table: TABLE, row: 8 }
const UNLINKED_ROW = { table: TABLE, row: 9 }

/**
 * @param {{ row: number, errorCode: string, severity?: ValidationIssue['severity'] }} params
 * @returns {ValidationIssue}
 */
const crossYearIssue = ({
  row,
  errorCode,
  severity = VALIDATION_SEVERITY.FATAL
}) => ({
  severity,
  category: VALIDATION_CATEGORY.BUSINESS,
  message: `Previous year link ${errorCode}`,
  code: VALIDATION_CODE.PREVIOUS_YEAR_LINK,
  context: { location: { table: TABLE, row }, errorCode }
})

/**
 * @param {{ row: number, code: string, errorCode?: string, severity?: ValidationIssue['severity'] }} params
 * @returns {ValidationIssue}
 */
const rowIssue = ({
  row,
  code,
  errorCode,
  severity = VALIDATION_SEVERITY.FATAL
}) => ({
  severity,
  category: VALIDATION_CATEGORY.TECHNICAL,
  message: code,
  code,
  context: { location: { table: TABLE, row }, ...(errorCode && { errorCode }) }
})

describe('rejectedLinkedRowCountByErrorCode', () => {
  it.each([
    {
      behaviour: 'counts a cross-year rejection under its error code',
      issues: [
        crossYearIssue({
          row: 8,
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_NOT_FOUND
        })
      ],
      expected: { [VALIDATION_CODE.PREVIOUS_YEAR_ROW_NOT_FOUND]: 1 }
    },
    {
      behaviour:
        'counts a linked row once for an error code on two of its cells',
      issues: [
        crossYearIssue({
          row: 8,
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS
        }),
        crossYearIssue({
          row: 8,
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS
        })
      ],
      expected: { [VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS]: 1 }
    },
    {
      behaviour:
        'counts a linked row once under each error code that rejects it',
      issues: [
        crossYearIssue({
          row: 8,
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS
        }),
        crossYearIssue({
          row: 8,
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA
        })
      ],
      expected: {
        [VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS]: 1,
        [VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA]: 1
      }
    },
    {
      behaviour:
        'counts a field check on a linked row under its error code, not its generic code',
      issues: [
        rowIssue({
          row: 8,
          code: VALIDATION_CODE.CALCULATED_VALUE_MISMATCH,
          errorCode: VALIDATION_CODE.TONNAGE_CALCULATION_MISMATCH
        })
      ],
      expected: { [VALIDATION_CODE.TONNAGE_CALCULATION_MISMATCH]: 1 }
    },
    {
      behaviour:
        'counts a field check on a linked row under its code when it has no error code',
      issues: [rowIssue({ row: 8, code: VALIDATION_CODE.INVALID_TYPE })],
      expected: { [VALIDATION_CODE.INVALID_TYPE]: 1 }
    },
    {
      behaviour:
        'does not count a linked row excluded by an error, such as a missing required field',
      issues: [
        rowIssue({
          row: 8,
          code: VALIDATION_CODE.FIELD_REQUIRED,
          severity: VALIDATION_SEVERITY.ERROR
        })
      ],
      expected: {}
    },
    {
      behaviour: 'does not count a linked row with only a warning',
      issues: [
        rowIssue({
          row: 8,
          code: VALIDATION_CODE.TONNAGE_CALCULATION_MISMATCH,
          severity: VALIDATION_SEVERITY.WARNING
        })
      ],
      expected: {}
    },
    {
      behaviour: 'does not count an error on an unlinked row',
      issues: [
        rowIssue({
          row: UNLINKED_ROW.row,
          code: VALIDATION_CODE.TONNAGE_CALCULATION_MISMATCH
        })
      ],
      expected: {}
    },
    {
      behaviour: 'does not count an error on the whole log, which has no row',
      issues: [
        {
          severity: VALIDATION_SEVERITY.FATAL,
          category: VALIDATION_CATEGORY.TECHNICAL,
          message: 'Validation system error',
          code: VALIDATION_CODE.VALIDATION_SYSTEM_ERROR
        }
      ],
      expected: {}
    }
  ])('$behaviour', ({ issues, expected }) => {
    expect(
      Object.fromEntries(
        rejectedLinkedRowCountByErrorCode({ linkedRows: [LINKED_ROW], issues })
      )
    ).toEqual(expected)
  })
})
