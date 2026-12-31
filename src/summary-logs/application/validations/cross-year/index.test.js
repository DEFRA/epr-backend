import Joi from 'joi'

import {
  VALIDATION_CATEGORY,
  VALIDATION_CODE,
  VALIDATION_SEVERITY
} from '#common/enums/validation.js'
import { toYear } from '#common/helpers/dates/year.js'
import {
  PREVIOUS_YEAR_LINK_STATUS,
  COMPLETE_CONDITION
} from '#summary-logs/domain/linked-row.js'
import {
  createDateFieldSchema,
  isDateNoLaterThan
} from '#summary-logs/domain/table-schemas/shared/field-schemas.js'
import { SKIP_HEADER_ROW_TEXT } from '#summary-logs/domain/markers.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'

import { checkCrossYearRules } from './index.js'

/** @import {FilledInRow} from '../../fill-in-linked-rows.js' */
/** @import {Year} from '#common/helpers/dates/year.js' */
/** @import {PeriodRef} from '#reports/index.js' */
/** @import {SummaryLogValidationOptions} from '#summary-logs/domain/table-schemas/validation-pipeline.js' */
/** @import {YearLinking} from '#summary-logs/domain/table-schemas/index.js' */
/** @import {CrossYearTableSchema} from './index.js' */
/** @import {PreviousSubmissionRows} from './row-holding-the-link.js' */

const INTERIM_SITE = 'DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE'

const HEADERS = [
  'ROW_ID',
  'PREVIOUS_YEAR_ROW_ID',
  'DATE_OF_EXPORT',
  'OSR_NAME',
  'DATE_RECEIVED_BY_OSR',
  'DATE_REPATRIATED',
  'NET_WEIGHT',
  'WAS_THE_WASTE_REFUSED',
  'WAS_THE_WASTE_STOPPED',
  'TONNAGE_EXPORTED',
  INTERIM_SITE
]

/** @type {YearLinking} */
const LINKING_WITHOUT_RECEIVED_OVERSEAS = {
  previousYearRowIdField: 'PREVIOUS_YEAR_ROW_ID',
  previousYearTable: {
    rowIdField: 'ROW_ID',
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    unfilledValues: {},
    validationSchema: Joi.object(),
    identifyingColumns: []
  },
  suppliableOnLinkedRow: ['DATE_OF_EXPORT'],
  mayDifferBeforeCorrectionDeadline: ['NET_WEIGHT'],
  answeredLaterOnLinkedRow: ['WAS_THE_WASTE_REFUSED', 'WAS_THE_WASTE_STOPPED'],
  dateOfExportField: 'DATE_OF_EXPORT',
  prefilledOnLinkedRow: {},
  /**
   * @param {Record<string, unknown>} row
   * @param {Year} year
   */
  completeConditionsMetBy: (row, year) => [
    ...(isDateNoLaterThan(row.DATE_RECEIVED_BY_OSR, year)
      ? [
          {
            condition: COMPLETE_CONDITION.RECEIVED_BY_OSR,
            reportedOn: 'DATE_RECEIVED_BY_OSR'
          }
        ]
      : []),
    ...(row.DATE_REPATRIATED
      ? [
          {
            condition: COMPLETE_CONDITION.REPATRIATED,
            reportedOn: 'DATE_REPATRIATED'
          }
        ]
      : []),
    ...(row.WAS_THE_WASTE_STOPPED === 'No'
      ? [
          {
            condition: COMPLETE_CONDITION.RECEIVED_BY_OSR,
            reportedOn: 'PREVIOUS_YEAR_ROW_ID'
          }
        ]
      : [])
  ],
  requiredOnPreviousYearRow: [{ require: ['NET_WEIGHT'] }],
  belongsOnPreviousYearRow: [],
  shownWhenCorrectedAfterDeadline: []
}

const tableSchemas = {
  LOADS: {
    rowIdField: 'ROW_ID',
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    linking: {
      ...LINKING_WITHOUT_RECEIVED_OVERSEAS,
      receivedOverseas: {
        dateField: 'DATE_RECEIVED_BY_OSR',
        refusedField: 'WAS_THE_WASTE_REFUSED'
      }
    },
    validationSchema: Joi.object({
      ROW_ID: Joi.number().integer().min(1000),
      PREVIOUS_YEAR_ROW_ID: Joi.number().integer().min(1000),
      DATE_OF_EXPORT: createDateFieldSchema()
    }).unknown(true)
  }
}

/** @param {Partial<YearLinking>} linking */
const schemasWithLinking = (linking) => ({
  LOADS: {
    ...tableSchemas.LOADS,
    linking: { ...tableSchemas.LOADS.linking, ...linking }
  }
})

/** @type {SummaryLogValidationOptions} */
const BEFORE_2026_CORRECTION_DEADLINE = {
  summaryLogYear: toYear(2027),
  createdAt: new Date('2027-01-10T09:00:00.000Z'),
  registeredOnly: false,
  rejectsFutureDates: true
}

/** @type {SummaryLogValidationOptions} */
const AFTER_2026_CORRECTION_DEADLINE = {
  ...BEFORE_2026_CORRECTION_DEADLINE,
  createdAt: new Date('2027-02-28T00:00:00.000Z')
}

const KEPT_AS_ENTERED = new Set(['ROW_ID', 'PREVIOUS_YEAR_ROW_ID'])

/**
 * @param {Record<string, unknown>} cells
 * @returns {unknown[]}
 */
const rowOf = (cells) => HEADERS.map((header) => cells[header] ?? null)

/**
 * @param {{
 *   rowNumber?: number,
 *   rowId?: number | string | null,
 *   previousYearRowId?: number,
 *   previousSummaryLogYear?: Year,
 *   dateOfExport: unknown,
 *   previousYearDateOfExport?: unknown,
 *   suppliedFields?: string[],
 *   previousYearCompletion?: Record<string, unknown>,
 *   dateReceivedByOsr?: string,
 *   osrName?: string | null,
 *   interimSite?: string | null,
 *   netWeight?: number | null,
 *   wasteRefused?: string | null,
 *   wasteStopped?: string | null
 * }} row
 * @returns {FilledInRow}
 */
const filledInRow = ({
  rowNumber = 8,
  rowId = 1001,
  previousYearRowId = 1500,
  previousSummaryLogYear = toYear(2026),
  dateOfExport,
  previousYearDateOfExport = '2026-11-01',
  suppliedFields = ['DATE_OF_EXPORT'],
  previousYearCompletion = {},
  dateReceivedByOsr,
  osrName = null,
  interimSite = null,
  netWeight = null,
  wasteRefused = null,
  wasteStopped = null
}) => {
  /** @type {Record<string, unknown>} */
  const previousYear = {
    ROW_ID: previousYearRowId,
    DATE_OF_EXPORT: previousYearDateOfExport,
    OSR_NAME: 'Overseas 2026 Ltd',
    DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE: 'No',
    NET_WEIGHT: 850,
    ...previousYearCompletion
  }
  /** @type {Record<string, unknown>} */
  const enteredCells = {
    ROW_ID: rowId,
    PREVIOUS_YEAR_ROW_ID: previousYearRowId,
    DATE_OF_EXPORT: dateOfExport,
    OSR_NAME: osrName,
    DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE: interimSite,
    DATE_RECEIVED_BY_OSR: dateReceivedByOsr,
    NET_WEIGHT: netWeight,
    WAS_THE_WASTE_REFUSED: wasteRefused,
    WAS_THE_WASTE_STOPPED: wasteStopped
  }
  const entered = rowOf(enteredCells)
  const values = rowOf(
    Object.fromEntries(
      HEADERS.map((header) => [
        header,
        KEPT_AS_ENTERED.has(header) || suppliedFields.includes(header)
          ? enteredCells[header]
          : previousYear[header]
      ])
    )
  )
  return {
    rowNumber,
    values,
    previousYearLink: {
      status: PREVIOUS_YEAR_LINK_STATUS.FOUND,
      link: {
        year: previousSummaryLogYear,
        rowId: String(previousYearRowId),
        rowStateId: `row-state-${previousYearRowId}`,
        suppliedFields
      },
      entered,
      previousYear
    }
  }
}

/**
 * @param {{ rowNumber?: number, rowId?: number | string | null, previousYearRowId: unknown }} row
 * @returns {FilledInRow}
 */
const unmatchedRow = ({ rowNumber = 8, rowId = 1001, previousYearRowId }) => ({
  rowNumber,
  values: rowOf({
    ROW_ID: rowId,
    PREVIOUS_YEAR_ROW_ID: previousYearRowId,
    DATE_OF_EXPORT: '2027-01-04',
    OSR_NAME: 'Overseas Ltd'
  }),
  previousYearLink: {
    status: PREVIOUS_YEAR_LINK_STATUS.NOT_FOUND,
    previousYearRowId: String(previousYearRowId)
  }
})

/**
 * @param {{ row: number, rowId: string, column: string, header: string }} cell
 * @param {{ errorCode: string, actual: unknown, previousYearRowId?: string, alreadyLinkedRowId?: string, deadline?: string, affectedReport?: PeriodRef }} issue
 */
const previousYearLinkIssue = (
  cell,
  {
    errorCode,
    actual,
    previousYearRowId,
    alreadyLinkedRowId,
    deadline,
    affectedReport
  }
) => ({
  category: VALIDATION_CATEGORY.BUSINESS,
  severity: VALIDATION_SEVERITY.FATAL,
  message: `Previous year link ${errorCode} in column '${cell.header}'`,
  code: VALIDATION_CODE.PREVIOUS_YEAR_LINK,
  context: {
    location: { sheet: 'Exported', table: 'LOADS', ...cell },
    actual,
    errorCode,
    previousYear: 2026,
    ...(previousYearRowId && { previousYearRowId }),
    ...(alreadyLinkedRowId && { alreadyLinkedRowId }),
    ...(deadline && { deadline }),
    ...(affectedReport && { affectedReport })
  }
})

/**
 * @param {FilledInRow[]} rows
 * @param {SummaryLogValidationOptions} [options]
 * @param {Record<string, CrossYearTableSchema>} [schemas]
 * @param {PreviousSubmissionRows | null} [previousSubmission]
 */
const check = (
  rows,
  options = BEFORE_2026_CORRECTION_DEADLINE,
  schemas = tableSchemas,
  previousSubmission = null
) =>
  checkCrossYearRules({
    parsed: {
      meta: {},
      data: {
        LOADS: {
          location: { sheet: 'Exported', row: 7, column: 'B' },
          headers: HEADERS,
          rows
        }
      }
    },
    tableSchemas: schemas,
    options,
    previousSubmission
  }).issues.getAllIssues()

/**
 * @param {FilledInRow[]} rows
 * @param {SummaryLogValidationOptions} [options]
 */
const correctedRows = (rows, options = AFTER_2026_CORRECTION_DEADLINE) =>
  checkCrossYearRules({
    parsed: {
      meta: {},
      data: {
        LOADS: {
          location: { sheet: 'Exported', row: 7, column: 'B' },
          headers: HEADERS,
          rows
        }
      }
    },
    tableSchemas: schemasWithLinking({
      suppliableOnLinkedRow: ['DATE_OF_EXPORT', INTERIM_SITE],
      shownWhenCorrectedAfterDeadline: [INTERIM_SITE]
    }),
    options,
    previousSubmission: null
  }).rowsCorrectedAfterDeadline

describe('checkCrossYearRules', () => {
  it('rejects a date a linked row supplies in an earlier year that can still be corrected', () => {
    expect(
      check([
        filledInRow({
          dateOfExport: '2026-12-28',
          previousYearDateOfExport: null
        })
      ])
    ).toStrictEqual([
      {
        category: VALIDATION_CATEGORY.TECHNICAL,
        severity: VALIDATION_SEVERITY.FATAL,
        message:
          "Invalid value in column 'DATE_OF_EXPORT': must not be in an earlier year whose summary log is still open",
        code: VALIDATION_CODE.INVALID_DATE,
        context: {
          location: {
            sheet: 'Exported',
            table: 'LOADS',
            row: 8,
            rowId: '1001',
            column: 'D',
            header: 'DATE_OF_EXPORT'
          },
          actual: '2026-12-28',
          expected: 2027,
          deadline: '2027-02-27',
          errorCode: VALIDATION_CODE.DATE_BEFORE_SUMMARY_LOG_YEAR
        }
      }
    ])
  })

  it('rejects a linked row with no row ID, without checking its dates', () => {
    expect(
      check([filledInRow({ rowId: null, dateOfExport: '2026-12-28' })])
    ).toStrictEqual([
      {
        category: VALIDATION_CATEGORY.TECHNICAL,
        severity: VALIDATION_SEVERITY.FATAL,
        message: 'Missing required field: ROW_ID',
        code: VALIDATION_CODE.FIELD_REQUIRED,
        context: {
          location: {
            sheet: 'Exported',
            table: 'LOADS',
            row: 8,
            column: 'B',
            header: 'ROW_ID'
          },
          actual: null
        }
      }
    ])
  })

  it.each([
    ['as text', '2026-12-28'],
    ['as a date cell', new Date('2026-12-28T00:00:00.000Z')]
  ])(
    'accepts a supplied date that repeats the previous-year row, stored %s',
    (_, previousYearDateOfExport) => {
      expect(
        check([
          filledInRow({ dateOfExport: '2026-12-28', previousYearDateOfExport })
        ])
      ).toStrictEqual([])
    }
  )

  it('rejects a supplied date in an earlier year that can still be corrected, in a column that may differ from the previous year row', () => {
    const dateOfExportMayDiffer = schemasWithLinking({
      mayDifferBeforeCorrectionDeadline: ['DATE_OF_EXPORT']
    })

    expect(
      check(
        [filledInRow({ dateOfExport: '2026-12-28' })],
        BEFORE_2026_CORRECTION_DEADLINE,
        dateOfExportMayDiffer
      ).map(({ context }) => context?.errorCode)
    ).toStrictEqual([VALIDATION_CODE.DATE_BEFORE_SUMMARY_LOG_YEAR])
  })

  it('accepts a supplied date once the earlier year can no longer be corrected', () => {
    expect(
      check(
        [filledInRow({ dateOfExport: '2026-12-28' })],
        AFTER_2026_CORRECTION_DEADLINE
      )
    ).toStrictEqual([])
  })

  it('leaves a date the row did not supply, taken from the previous-year row, alone', () => {
    expect(
      check([
        filledInRow({
          dateOfExport: '2026-12-28',
          previousYearDateOfExport: '2026-12-28',
          suppliedFields: []
        })
      ])
    ).toStrictEqual([])
  })

  it.each([
    ['a date in a later year', '2028-01-05'],
    ['an invalid date', 'not a date']
  ])('leaves %s to the data syntax check', (_, dateOfExport) => {
    expect(
      check([filledInRow({ dateOfExport, previousYearDateOfExport: null })])
    ).toStrictEqual([])
  })

  it('ignores a supplied column with no value rule', () => {
    expect(
      check([
        filledInRow({
          dateOfExport: '2026-11-01',
          suppliedFields: ['DATE_OF_EXPORT', 'OSR_NAME'],
          osrName: 'Overseas Ltd',
          previousYearCompletion: { OSR_NAME: null }
        })
      ])
    ).toStrictEqual([])
  })

  it('ignores a row not filled in from a previous-year row', () => {
    const { previousYearLink: _, ...unlinked } = filledInRow({
      dateOfExport: '2026-12-28'
    })
    expect(check([unlinked])).toStrictEqual([])
  })

  describe('a previous year row ID that names no previous-year row', () => {
    it('rejects the row on its previous year row ID', () => {
      expect(check([unmatchedRow({ previousYearRowId: 1888 })])).toStrictEqual([
        previousYearLinkIssue(
          {
            row: 8,
            rowId: '1001',
            column: 'C',
            header: 'PREVIOUS_YEAR_ROW_ID'
          },
          {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_NOT_FOUND,
            actual: 1888
          }
        )
      ])
    })

    it('rejects every row naming one, even the same one', () => {
      expect(
        check([
          unmatchedRow({ previousYearRowId: 1888 }),
          unmatchedRow({ rowNumber: 9, rowId: 1002, previousYearRowId: 1888 })
        ]).map(({ context }) => context?.location?.rowId)
      ).toStrictEqual(['1001', '1002'])
    })

    it.each([
      ['text', 'abc'],
      ['a number below the lowest row ID', 12]
    ])(
      'leaves one that is %s to the data syntax check',
      (_, previousYearRowId) => {
        expect(check([unmatchedRow({ previousYearRowId })])).toStrictEqual([])
      }
    )

    it("ignores the template's description row", () => {
      expect(
        check([
          unmatchedRow({
            rowId: 'Row ID (auto-filled)',
            previousYearRowId: 1888
          })
        ])
      ).toStrictEqual([])
    })

    it('ignores a row with no row ID', () => {
      expect(
        check([unmatchedRow({ rowId: null, previousYearRowId: 16003 })])
      ).toStrictEqual([])
    })

    it('does not depend on the correction deadline', () => {
      expect(
        check([unmatchedRow({ previousYearRowId: 1888 })], {
          ...BEFORE_2026_CORRECTION_DEADLINE,
          createdAt: new Date('2027-06-01T00:00:00.000Z')
        })
      ).toHaveLength(1)
    })
  })

  describe('a previous year row that is complete', () => {
    it('rejects a link to a received load on its received date, left blank', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: { DATE_RECEIVED_BY_OSR: '2026-12-14' }
          })
        ])
      ).toStrictEqual([
        previousYearLinkIssue(
          {
            row: 8,
            rowId: '1001',
            column: 'F',
            header: 'DATE_RECEIVED_BY_OSR'
          },
          {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR,
            actual: null,
            previousYearRowId: '1500'
          }
        )
      ])
    })

    it('shows the received date the linked row entered itself', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: { DATE_RECEIVED_BY_OSR: '2026-12-14' },
            dateReceivedByOsr: '2027-01-05',
            suppliedFields: ['DATE_OF_EXPORT', 'DATE_RECEIVED_BY_OSR']
          })
        ])
          .filter(
            ({ context }) =>
              context?.errorCode ===
              VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR
          )
          .map(({ context }) => context?.actual)
      ).toStrictEqual(['2027-01-05'])
    })

    it('shows the previous year Row ID the linked row entered, for a complete condition with no date to point at', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: { WAS_THE_WASTE_STOPPED: 'No' }
          })
        ])
      ).toStrictEqual([
        previousYearLinkIssue(
          {
            row: 8,
            rowId: '1001',
            column: 'C',
            header: 'PREVIOUS_YEAR_ROW_ID'
          },
          {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR,
            actual: 1500,
            previousYearRowId: '1500'
          }
        )
      ])
    })

    it('accepts a link to a row whose received date is after its year', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: { DATE_RECEIVED_BY_OSR: '2027-01-05' }
          })
        ])
      ).toStrictEqual([])
    })

    it('rejects a link to a repatriated load on its repatriation date, left blank', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: { DATE_REPATRIATED: '2026-12-20' }
          })
        ])
      ).toStrictEqual([
        previousYearLinkIssue(
          { row: 8, rowId: '1001', column: 'G', header: 'DATE_REPATRIATED' },
          {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_REPATRIATED,
            actual: null,
            previousYearRowId: '1500'
          }
        )
      ])
    })

    it('rejects a link to a load both received and repatriated on both dates', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: {
              DATE_RECEIVED_BY_OSR: '2026-12-14',
              DATE_REPATRIATED: '2026-12-20'
            }
          })
        ]).map(({ context }) => context?.errorCode)
      ).toStrictEqual([
        VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR,
        VALIDATION_CODE.PREVIOUS_YEAR_ROW_REPATRIATED
      ])
    })

    it.for([
      {
        description: 'the values the row gives differently',
        row: {
          dateOfExport: '2026-11-01',
          osrName: 'Overseas Ltd',
          previousYearCompletion: { DATE_RECEIVED_BY_OSR: '2026-12-14' }
        },
        errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR
      },
      {
        description: 'a date the row supplies in an earlier year',
        row: {
          dateOfExport: '2026-12-28',
          previousYearDateOfExport: null,
          previousYearCompletion: { DATE_REPATRIATED: '2026-12-20' }
        },
        errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_REPATRIATED
      }
    ])(
      'reports only that the row cannot be linked, not $description',
      ({ row, errorCode }) => {
        expect(
          check([filledInRow(row)]).map(({ context }) => context?.errorCode)
        ).toStrictEqual([errorCode])
      }
    )

    it('does not depend on the correction deadline', () => {
      expect(
        check(
          [
            filledInRow({
              dateOfExport: '2026-11-01',
              previousYearCompletion: { DATE_RECEIVED_BY_OSR: '2026-12-14' }
            })
          ],
          {
            ...BEFORE_2026_CORRECTION_DEADLINE,
            createdAt: new Date('2027-06-01T00:00:00.000Z')
          }
        )
      ).toHaveLength(1)
    })
  })

  describe('a previous year row linked by more than one row', () => {
    /**
     * @param {{ rowNumber: number, rowId: number | string, previousYearRowId?: number }} row
     */
    const rowLinking = ({ rowNumber, rowId, previousYearRowId = 1500 }) =>
      filledInRow({
        rowNumber,
        rowId,
        previousYearRowId,
        dateOfExport: '2026-11-01'
      })

    /**
     * @param {...{ rowId: number, previousYearRowId?: number }} rows
     * @returns {PreviousSubmissionRows}
     */
    const lastSubmittedLog = (...rows) => ({
      wasteRecordStates: rows.map(({ rowId, previousYearRowId }) => ({
        wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
        rowId: String(rowId),
        ...(previousYearRowId !== undefined && {
          link: {
            year: toYear(2026),
            rowId: String(previousYearRowId),
            rowStateId: `row-state-${previousYearRowId}`,
            suppliedFields: []
          }
        })
      }))
    })

    /** @param {ReturnType<typeof check>} issues */
    const alreadyLinkedErrorsOf = (issues) =>
      issues
        .filter(
          ({ context }) =>
            context?.errorCode ===
            VALIDATION_CODE.PREVIOUS_YEAR_ROW_ALREADY_LINKED
        )
        .map(({ context }) => ({
          rowId: context?.location?.rowId,
          alreadyLinkedRowId: context?.alreadyLinkedRowId
        }))

    it('rejects the second row linking the same previous year row, on its previous year row ID, naming the first', () => {
      expect(
        check([
          rowLinking({ rowNumber: 8, rowId: 1001 }),
          rowLinking({ rowNumber: 9, rowId: 1002 })
        ])
      ).toStrictEqual([
        previousYearLinkIssue(
          {
            row: 9,
            rowId: '1002',
            column: 'C',
            header: 'PREVIOUS_YEAR_ROW_ID'
          },
          {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_ALREADY_LINKED,
            actual: 1500,
            previousYearRowId: '1500',
            alreadyLinkedRowId: '1001'
          }
        )
      ])
    })

    it('rejects every row after the first, each naming the first', () => {
      expect(
        alreadyLinkedErrorsOf(
          check([
            rowLinking({ rowNumber: 8, rowId: 1001 }),
            rowLinking({ rowNumber: 9, rowId: 1002 }),
            rowLinking({ rowNumber: 10, rowId: 1003 })
          ])
        )
      ).toStrictEqual([
        { rowId: '1002', alreadyLinkedRowId: '1001' },
        { rowId: '1003', alreadyLinkedRowId: '1001' }
      ])
    })

    it('keeps the link on the row submitted with it, even when a new row above it links the same previous year row', () => {
      expect(
        alreadyLinkedErrorsOf(
          check(
            [
              rowLinking({ rowNumber: 8, rowId: 1002 }),
              rowLinking({ rowNumber: 9, rowId: 1001 })
            ],
            BEFORE_2026_CORRECTION_DEADLINE,
            tableSchemas,
            lastSubmittedLog(
              { rowId: 1000 },
              { rowId: 1001, previousYearRowId: 1500 }
            )
          )
        )
      ).toStrictEqual([{ rowId: '1002', alreadyLinkedRowId: '1001' }])
    })

    it('keeps the link on the first row when the row submitted with it now links a different previous year row', () => {
      expect(
        alreadyLinkedErrorsOf(
          check(
            [
              rowLinking({ rowNumber: 8, rowId: 1002 }),
              rowLinking({ rowNumber: 9, rowId: 1003 }),
              rowLinking({
                rowNumber: 10,
                rowId: 1001,
                previousYearRowId: 1501
              })
            ],
            BEFORE_2026_CORRECTION_DEADLINE,
            tableSchemas,
            lastSubmittedLog({ rowId: 1001, previousYearRowId: 1500 })
          )
        )
      ).toStrictEqual([{ rowId: '1003', alreadyLinkedRowId: '1002' }])
    })

    it('accepts rows that each link a different previous year row', () => {
      expect(
        check([
          rowLinking({ rowNumber: 8, rowId: 1001, previousYearRowId: 1500 }),
          rowLinking({ rowNumber: 9, rowId: 1002, previousYearRowId: 1501 })
        ])
      ).toStrictEqual([])
    })

    it('rejects a second link to a complete previous year row as both complete and already linked', () => {
      /** @param {{ rowNumber: number, rowId: number }} row */
      const rowLinkingReceivedLoad = ({ rowNumber, rowId }) =>
        filledInRow({
          rowNumber,
          rowId,
          dateOfExport: '2026-11-01',
          previousYearCompletion: { DATE_RECEIVED_BY_OSR: '2026-12-14' }
        })

      expect(
        check([
          rowLinkingReceivedLoad({ rowNumber: 8, rowId: 1001 }),
          rowLinkingReceivedLoad({ rowNumber: 9, rowId: 1002 })
        ]).map(({ context }) => ({
          rowId: context?.location?.rowId,
          errorCode: context?.errorCode
        }))
      ).toStrictEqual([
        {
          rowId: '1001',
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR
        },
        {
          rowId: '1002',
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR
        },
        {
          rowId: '1002',
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_ALREADY_LINKED
        }
      ])
    })

    it('does not count a row with no row ID as the first', () => {
      expect(
        check([
          filledInRow({
            rowNumber: 8,
            rowId: null,
            dateOfExport: '2026-11-01'
          }),
          rowLinking({ rowNumber: 9, rowId: 1002 })
        ]).map(({ code }) => code)
      ).toStrictEqual([VALIDATION_CODE.FIELD_REQUIRED])
    })

    it.each([
      { rowId: 'abc', reason: 'not a number' },
      { rowId: 999, reason: "below the table's first row ID" }
    ])(
      'does not count a row whose row ID is $reason as the first',
      ({ rowId }) => {
        expect(
          alreadyLinkedErrorsOf(
            check([
              rowLinking({ rowNumber: 8, rowId }),
              rowLinking({ rowNumber: 9, rowId: 1002 })
            ])
          )
        ).toStrictEqual([{ rowId: String(rowId), alreadyLinkedRowId: '1002' }])
      }
    )

    it('accepts a row with an invalid row ID that is the only one linking its previous year row', () => {
      expect(
        alreadyLinkedErrorsOf(
          check([rowLinking({ rowNumber: 8, rowId: 'abc' })])
        )
      ).toStrictEqual([])
    })

    it('does not depend on the correction deadline', () => {
      expect(
        alreadyLinkedErrorsOf(
          check(
            [
              rowLinking({ rowNumber: 8, rowId: 1001 }),
              rowLinking({ rowNumber: 9, rowId: 1002 })
            ],
            {
              ...BEFORE_2026_CORRECTION_DEADLINE,
              createdAt: new Date('2027-06-01T00:00:00.000Z')
            }
          )
        )
      ).toStrictEqual([{ rowId: '1002', alreadyLinkedRowId: '1001' }])
    })
  })

  describe('a linked row that gives a value different from the previous year row', () => {
    const OSR_NAME_CELL = {
      row: 8,
      rowId: '1001',
      column: 'E',
      header: 'OSR_NAME'
    }

    it('rejects the column on its cell while the previous year can still be corrected', () => {
      expect(
        check([
          filledInRow({ dateOfExport: '2026-11-01', osrName: 'Overseas Ltd' })
        ])
      ).toStrictEqual([
        previousYearLinkIssue(OSR_NAME_CELL, {
          errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS,
          actual: 'Overseas Ltd',
          previousYearRowId: '1500',
          deadline: '2027-02-27'
        })
      ])
    })

    it('rejects a 2026 date the row supplies differently as a different value, not an earlier-year date', () => {
      expect(
        check([filledInRow({ dateOfExport: '2026-12-28' })])
      ).toStrictEqual([
        previousYearLinkIssue(
          { row: 8, rowId: '1001', column: 'D', header: 'DATE_OF_EXPORT' },
          {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS,
            actual: '2026-12-28',
            previousYearRowId: '1500',
            deadline: '2027-02-27'
          }
        )
      ])
    })

    it('rejects each column it gives differently, in column order', () => {
      expect(
        check([
          filledInRow({ dateOfExport: '2027-01-20', osrName: 'Overseas Ltd' })
        ]).map(({ context }) => context?.location?.header)
      ).toStrictEqual(['DATE_OF_EXPORT', 'OSR_NAME'])
    })

    it.for([
      {
        description: 'repeats the previous year row',
        osrName: 'Overseas 2026 Ltd'
      },
      { description: 'leaves the column blank', osrName: null }
    ])('accepts a row that $description', ({ osrName }) => {
      expect(
        check([filledInRow({ dateOfExport: '2026-11-01', osrName })])
      ).toStrictEqual([])
    })

    it('accepts a column only the linked row fills', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            osrName: 'Overseas Ltd',
            previousYearCompletion: { OSR_NAME: null }
          })
        ])
      ).toStrictEqual([])
    })

    it.for([
      {
        description:
          'a previous year answer that means not yet, given as another answer',
        previousYear: 'No',
        entered: 'Yes'
      },
      {
        description:
          'a previous year answer that means not yet in lower case, given as another answer',
        previousYear: 'no',
        entered: 'Yes'
      },
      {
        description: 'an answer that repeats the previous year in another case',
        previousYear: 'Yes',
        entered: ' yes '
      }
    ])('accepts $description', ({ previousYear, entered }) => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2027-01-05',
            previousYearDateOfExport: null,
            wasteRefused: entered,
            previousYearCompletion: { WAS_THE_WASTE_REFUSED: previousYear }
          })
        ])
      ).toStrictEqual([])
    })

    it('rejects a previous year answer given as the answer that means not yet, in any case', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            wasteRefused: 'no',
            previousYearCompletion: { WAS_THE_WASTE_REFUSED: 'YES' }
          })
        ]).map(({ context }) => context?.errorCode)
      ).toStrictEqual([VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS])
    })

    it('rejects a previous year answer given as the answer that means not yet', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            wasteRefused: 'No',
            previousYearCompletion: { WAS_THE_WASTE_REFUSED: 'Yes' }
          })
        ])
      ).toStrictEqual([
        previousYearLinkIssue(
          {
            row: 8,
            rowId: '1001',
            column: 'I',
            header: 'WAS_THE_WASTE_REFUSED'
          },
          {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS,
            actual: 'No',
            previousYearRowId: '1500',
            deadline: '2027-02-27'
          }
        )
      ])
    })

    it('accepts a column that may differ before the correction deadline', () => {
      expect(
        check([filledInRow({ dateOfExport: '2026-11-01', netWeight: 0 })])
      ).toStrictEqual([])
    })

    it.for([
      {
        description: 'an accredited operator on the last correction day',
        registeredOnly: false,
        createdAt: '2027-02-27T23:59:59.000Z',
        deadline: '2027-02-27'
      },
      {
        description: 'a registered-only operator on the last correction day',
        registeredOnly: true,
        createdAt: '2027-03-20T23:59:59.000Z',
        deadline: '2027-03-20'
      }
    ])(
      'rejects it for $description',
      ({ registeredOnly, createdAt, deadline }) => {
        expect(
          check(
            [
              filledInRow({
                dateOfExport: '2026-11-01',
                osrName: 'Overseas Ltd'
              })
            ],
            {
              ...BEFORE_2026_CORRECTION_DEADLINE,
              registeredOnly,
              createdAt: new Date(createdAt)
            }
          )
        ).toStrictEqual([
          previousYearLinkIssue(OSR_NAME_CELL, {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS,
            actual: 'Overseas Ltd',
            previousYearRowId: '1500',
            deadline
          })
        ])
      }
    )

    it.for([
      {
        description:
          'an accredited operator the day after the correction deadline',
        registeredOnly: false,
        createdAt: '2027-02-28T00:00:00.000Z'
      },
      {
        description:
          'a registered-only operator the day after the correction deadline',
        registeredOnly: true,
        createdAt: '2027-03-21T00:00:00.000Z'
      }
    ])('accepts it for $description', ({ registeredOnly, createdAt }) => {
      expect(
        check(
          [
            filledInRow({ dateOfExport: '2026-11-01', osrName: 'Overseas Ltd' })
          ],
          {
            ...BEFORE_2026_CORRECTION_DEADLINE,
            registeredOnly,
            createdAt: new Date(createdAt)
          }
        )
      ).toStrictEqual([])
    })
  })

  describe('a previous year row missing data', () => {
    const missingNetWeight = () =>
      filledInRow({
        dateOfExport: '2026-11-01',
        previousYearCompletion: { NET_WEIGHT: null }
      })

    it('rejects each blank column on its own cell, with the previous year Row ID and the last day it can be added', () => {
      const schemas = schemasWithLinking({
        requiredOnPreviousYearRow: [{ require: ['OSR_NAME', 'NET_WEIGHT'] }]
      })
      const missingDataIssue = {
        errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
        actual: null,
        previousYearRowId: '1500',
        deadline: '2027-02-27'
      }

      expect(
        check(
          [
            filledInRow({
              dateOfExport: '2026-11-01',
              previousYearCompletion: { OSR_NAME: null, NET_WEIGHT: null }
            })
          ],
          BEFORE_2026_CORRECTION_DEADLINE,
          schemas
        )
      ).toStrictEqual([
        previousYearLinkIssue(
          { row: 8, rowId: '1001', column: 'E', header: 'OSR_NAME' },
          missingDataIssue
        ),
        previousYearLinkIssue(
          { row: 8, rowId: '1001', column: 'H', header: 'NET_WEIGHT' },
          missingDataIssue
        )
      ])
    })

    it('shows no data entered for a column the linked row leaves as the template filled it in', () => {
      const schemas = {
        LOADS: {
          ...tableSchemas.LOADS,
          linking: {
            ...tableSchemas.LOADS.linking,
            prefilledOnLinkedRow: { OSR_NAME: 'Not given' },
            requiredOnPreviousYearRow: [{ require: ['OSR_NAME'] }]
          }
        }
      }

      expect(
        check(
          [
            filledInRow({
              dateOfExport: '2026-11-01',
              osrName: 'Not given',
              previousYearCompletion: { OSR_NAME: null }
            })
          ],
          BEFORE_2026_CORRECTION_DEADLINE,
          schemas
        )
      ).toStrictEqual([
        previousYearLinkIssue(
          { row: 8, rowId: '1001', column: 'E', header: 'OSR_NAME' },
          {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
            actual: null,
            previousYearRowId: '1500',
            deadline: '2027-02-27'
          }
        )
      ])
    })

    /**
     * @type {Array<Pick<SummaryLogValidationOptions, 'registeredOnly'> & {
     *   description: string,
     *   createdAt: string,
     *   deadlines: string[]
     * }>}
     */
    const deadlineCases = [
      {
        description: 'accredited, on the last correction day',
        registeredOnly: false,
        createdAt: '2027-02-27T23:59:59.000Z',
        deadlines: ['2027-02-27']
      },
      {
        description: 'accredited, after the last correction day',
        registeredOnly: false,
        createdAt: '2027-02-28T00:00:00.000Z',
        deadlines: []
      },
      {
        description: 'registered-only, on the last correction day',
        registeredOnly: true,
        createdAt: '2027-03-20T23:59:59.000Z',
        deadlines: ['2027-03-20']
      },
      {
        description: 'registered-only, after the last correction day',
        registeredOnly: true,
        createdAt: '2027-03-21T00:00:00.000Z',
        deadlines: []
      }
    ]

    it.for(deadlineCases)(
      'applies until the correction deadline: $description',
      ({ registeredOnly, createdAt, deadlines }) => {
        expect(
          check([missingNetWeight()], {
            ...BEFORE_2026_CORRECTION_DEADLINE,
            registeredOnly,
            createdAt: new Date(createdAt)
          }).map(({ context }) => context?.deadline)
        ).toStrictEqual(deadlines)
      }
    )

    it('reports only that the previous year row is complete when it is also missing data', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: {
              NET_WEIGHT: null,
              DATE_RECEIVED_BY_OSR: '2026-12-14'
            }
          })
        ]).map(({ context }) => context?.errorCode)
      ).toStrictEqual([VALIDATION_CODE.PREVIOUS_YEAR_ROW_RECEIVED_BY_OSR])
    })

    it('reports only that the previous year row is already linked when it is also missing data', () => {
      /**
       * @param {number} rowNumber
       * @param {number} rowId
       */
      const linkingRowWithNoNetWeight = (rowNumber, rowId) =>
        filledInRow({
          rowNumber,
          rowId,
          dateOfExport: '2026-11-01',
          previousYearCompletion: { NET_WEIGHT: null }
        })

      expect(
        check([
          linkingRowWithNoNetWeight(8, 1001),
          linkingRowWithNoNetWeight(9, 1002)
        ]).map(({ context }) => [context?.location?.rowId, context?.errorCode])
      ).toStrictEqual([
        ['1001', VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA],
        ['1002', VALIDATION_CODE.PREVIOUS_YEAR_ROW_ALREADY_LINKED]
      ])
    })

    describe('a column that belongs on the previous year row', () => {
      const OSR_NAME_CELL = {
        row: 8,
        rowId: '1001',
        column: 'E',
        header: 'OSR_NAME'
      }

      /**
       * @param {{ previousYearOsrName: string | null, osrName: string | null }} names
       */
      const linkedRowWithOsrNames = ({ previousYearOsrName, osrName }) =>
        filledInRow({
          dateOfExport: '2026-11-01',
          osrName,
          previousYearCompletion: { OSR_NAME: previousYearOsrName }
        })

      const schemas = schemasWithLinking({
        belongsOnPreviousYearRow: ['OSR_NAME']
      })

      /**
       * @param {FilledInRow[]} rows
       * @param {SummaryLogValidationOptions} [options]
       */
      const checkWithOsrNameOnPreviousYearRow = (
        rows,
        options = BEFORE_2026_CORRECTION_DEADLINE
      ) => check(rows, options, schemas)

      it('rejects a value the linked row gives where the previous year row left it blank, showing what was entered', () => {
        expect(
          checkWithOsrNameOnPreviousYearRow([
            linkedRowWithOsrNames({
              previousYearOsrName: null,
              osrName: ' Overseas Ltd '
            })
          ])
        ).toStrictEqual([
          previousYearLinkIssue(OSR_NAME_CELL, {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
            actual: ' Overseas Ltd ',
            previousYearRowId: '1500',
            deadline: '2027-02-27'
          })
        ])
      })

      it('reports it after the columns the previous year row should already hold', () => {
        expect(
          checkWithOsrNameOnPreviousYearRow([
            filledInRow({
              dateOfExport: '2026-11-01',
              osrName: 'Overseas Ltd',
              previousYearCompletion: { OSR_NAME: null, NET_WEIGHT: null }
            })
          ]).map(({ context }) => context?.location?.header)
        ).toStrictEqual(['NET_WEIGHT', 'OSR_NAME'])
      })

      it.for([
        {
          description: 'blank on both rows',
          previousYearOsrName: null,
          osrName: null
        },
        {
          description: 'only spaces on the linked row',
          previousYearOsrName: null,
          osrName: '   '
        },
        {
          description: 'the same on both rows',
          previousYearOsrName: 'Overseas 2026 Ltd',
          osrName: 'Overseas 2026 Ltd'
        },
        {
          description: 'blank on the linked row only',
          previousYearOsrName: 'Overseas 2026 Ltd',
          osrName: null
        }
      ])(
        'accepts it when it is $description',
        ({ previousYearOsrName, osrName }) => {
          expect(
            checkWithOsrNameOnPreviousYearRow([
              linkedRowWithOsrNames({ previousYearOsrName, osrName })
            ])
          ).toStrictEqual([])
        }
      )

      it('reports a value the linked row gives differently as a different value, not missing data', () => {
        expect(
          checkWithOsrNameOnPreviousYearRow([
            linkedRowWithOsrNames({
              previousYearOsrName: 'Overseas 2026 Ltd',
              osrName: 'Overseas Ltd'
            })
          ]).map(({ context }) => context?.errorCode)
        ).toStrictEqual([VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS])
      })

      it.for([
        {
          description: 'on the last correction day',
          createdAt: '2027-02-27T23:59:59.000Z',
          errorCodes: [VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA]
        },
        {
          description: 'after the last correction day',
          createdAt: '2027-02-28T00:00:00.000Z',
          errorCodes: []
        }
      ])(
        'applies until the correction deadline: $description',
        ({ createdAt, errorCodes }) => {
          expect(
            checkWithOsrNameOnPreviousYearRow(
              [
                linkedRowWithOsrNames({
                  previousYearOsrName: null,
                  osrName: 'Overseas Ltd'
                })
              ],
              {
                ...BEFORE_2026_CORRECTION_DEADLINE,
                createdAt: new Date(createdAt)
              }
            ).map(({ context }) => context?.errorCode)
          ).toStrictEqual(errorCodes)
        }
      )
    })

    describe('a refusal or stop recorded only on the linked row, for a load exported in the previous year', () => {
      const REFUSED_OR_STOPPED_CELLS = {
        WAS_THE_WASTE_REFUSED: { column: 'I', answer: 'wasteRefused' },
        WAS_THE_WASTE_STOPPED: { column: 'J', answer: 'wasteStopped' }
      }

      /**
       * @param {{
       *   header: keyof typeof REFUSED_OR_STOPPED_CELLS,
       *   previousYear: string | null,
       *   entered: string,
       *   previousYearDateOfExport?: string | null
       * }} answers
       */
      const linkedRowAnswering = ({
        header,
        previousYear,
        entered,
        previousYearDateOfExport = '2026-11-01'
      }) =>
        filledInRow({
          dateOfExport: previousYearDateOfExport ?? '2027-01-05',
          previousYearDateOfExport,
          suppliedFields: ['DATE_OF_EXPORT', header],
          [REFUSED_OR_STOPPED_CELLS[header].answer]: entered,
          previousYearCompletion: { [header]: previousYear }
        })

      it.for([
        { header: 'WAS_THE_WASTE_REFUSED', previousYear: null },
        { header: 'WAS_THE_WASTE_REFUSED', previousYear: 'No' },
        { header: 'WAS_THE_WASTE_REFUSED', previousYear: 'no' },
        { header: 'WAS_THE_WASTE_STOPPED', previousYear: null }
      ])(
        'rejects a "Yes" for $header where the previous year row has $previousYear, on that cell, while 2026 can still be corrected',
        ({ header, previousYear }) => {
          expect(
            check([
              linkedRowAnswering({
                header: /** @type {keyof typeof REFUSED_OR_STOPPED_CELLS} */ (
                  header
                ),
                previousYear,
                entered: 'Yes'
              })
            ])
          ).toStrictEqual([
            previousYearLinkIssue(
              {
                row: 8,
                rowId: '1001',
                column:
                  REFUSED_OR_STOPPED_CELLS[
                    /** @type {keyof typeof REFUSED_OR_STOPPED_CELLS} */ (
                      header
                    )
                  ].column,
                header
              },
              {
                errorCode:
                  VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED,
                actual: 'Yes',
                previousYearRowId: '1500',
                deadline: '2027-02-27',
                affectedReport: {
                  year: toYear(2026),
                  cadence: 'monthly',
                  period: 11
                }
              }
            )
          ])
        }
      )

      it('names the quarter of the previous year date of export as the affected report for a registered-only exporter', () => {
        expect(
          check(
            [
              linkedRowAnswering({
                header: 'WAS_THE_WASTE_STOPPED',
                previousYear: null,
                entered: 'Yes'
              })
            ],
            { ...BEFORE_2026_CORRECTION_DEADLINE, registeredOnly: true }
          ).map(({ context }) => context?.affectedReport)
        ).toStrictEqual([{ year: 2026, cadence: 'quarterly', period: 4 }])
      })

      it('accepts a refusal only on the 2028 row when the linked 2027 row was exported in December 2026', () => {
        expect(
          check(
            [
              filledInRow({
                previousSummaryLogYear: toYear(2027),
                dateOfExport: '2026-12-10',
                previousYearDateOfExport: '2026-12-10',
                suppliedFields: ['DATE_OF_EXPORT', 'WAS_THE_WASTE_REFUSED'],
                wasteRefused: 'Yes'
              })
            ],
            {
              ...BEFORE_2026_CORRECTION_DEADLINE,
              summaryLogYear: toYear(2028),
              createdAt: new Date('2028-01-10T09:00:00.000Z')
            }
          )
        ).toStrictEqual([])
      })

      it('accepts it when the previous year row has no date of export', () => {
        expect(
          check([
            linkedRowAnswering({
              header: 'WAS_THE_WASTE_REFUSED',
              previousYear: 'No',
              entered: 'Yes',
              previousYearDateOfExport: null
            })
          ])
        ).toStrictEqual([])
      })

      it.for([{ previousYear: null }, { previousYear: 'No' }])(
        'accepts a linked "No" where the previous year row has $previousYear',
        ({ previousYear }) => {
          expect(
            check([
              linkedRowAnswering({
                header: 'WAS_THE_WASTE_REFUSED',
                previousYear,
                entered: 'No'
              })
            ])
          ).toStrictEqual([])
        }
      )

      it('leaves a linked row that exports on another date to the different-value rule', () => {
        expect(
          check([
            filledInRow({
              dateOfExport: '2027-01-05',
              suppliedFields: ['DATE_OF_EXPORT', 'WAS_THE_WASTE_REFUSED'],
              wasteRefused: 'Yes',
              previousYearCompletion: { WAS_THE_WASTE_REFUSED: 'No' }
            })
          ]).map(({ context }) => [
            context?.errorCode,
            context?.location?.header
          ])
        ).toStrictEqual([
          [VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS, 'DATE_OF_EXPORT']
        ])
      })

      it('accepts it once 2026 can no longer be corrected', () => {
        expect(
          check(
            [
              linkedRowAnswering({
                header: 'WAS_THE_WASTE_STOPPED',
                previousYear: null,
                entered: 'Yes'
              })
            ],
            AFTER_2026_CORRECTION_DEADLINE
          )
        ).toStrictEqual([])
      })
    })

    it('reports only the missing data, not the values the linked row gives differently', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-12-28',
            osrName: 'Overseas Ltd',
            previousYearCompletion: { NET_WEIGHT: null }
          })
        ]).map(({ context }) => context?.errorCode)
      ).toStrictEqual([VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA])
    })

    describe('a previous year row with a tonnage exported but no date of export', () => {
      const DATE_OF_EXPORT_CELL = {
        row: 8,
        rowId: '1001',
        column: 'D',
        header: 'DATE_OF_EXPORT'
      }

      const exported = {
        tonnageField: 'TONNAGE_EXPORTED',
        dateField: 'DATE_OF_EXPORT'
      }

      const schemas = schemasWithLinking({
        exported,
        requiredOnPreviousYearRow: [
          { require: ['NET_WEIGHT'] },
          { whenAnyOf: ['TONNAGE_EXPORTED'], require: ['DATE_OF_EXPORT'] }
        ]
      })

      const dateOfExportAlwaysRequired = schemasWithLinking({
        exported,
        requiredOnPreviousYearRow: [{ require: ['DATE_OF_EXPORT'] }]
      })

      /**
       * @param {{
       *   dateOfExport: string | null,
       *   tonnageExported?: number | null,
       *   netWeight?: number | null
       * }} row
       */
      const linkedToRowWithNoDateOfExport = ({
        dateOfExport,
        tonnageExported = 10,
        netWeight = 850
      }) =>
        filledInRow({
          dateOfExport,
          previousYearDateOfExport: null,
          suppliedFields: dateOfExport === null ? [] : ['DATE_OF_EXPORT'],
          previousYearCompletion: {
            TONNAGE_EXPORTED: tonnageExported,
            NET_WEIGHT: netWeight
          }
        })

      it('rejects the date of export as exported without a date when the linked row enters one', () => {
        expect(
          check(
            [linkedToRowWithNoDateOfExport({ dateOfExport: '2027-01-14' })],
            BEFORE_2026_CORRECTION_DEADLINE,
            schemas
          )
        ).toStrictEqual([
          previousYearLinkIssue(DATE_OF_EXPORT_CELL, {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_EXPORTED_WITHOUT_DATE,
            actual: '2027-01-14',
            previousYearRowId: '1500',
            deadline: '2027-02-27'
          })
        ])
      })

      it('keeps the missing data error on the date of export when the linked row enters no date', () => {
        expect(
          check(
            [linkedToRowWithNoDateOfExport({ dateOfExport: null })],
            BEFORE_2026_CORRECTION_DEADLINE,
            schemas
          )
        ).toStrictEqual([
          previousYearLinkIssue(DATE_OF_EXPORT_CELL, {
            errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA,
            actual: null,
            previousYearRowId: '1500',
            deadline: '2027-02-27'
          })
        ])
      })

      it('keeps the missing data error on the date of export when the previous year row has no tonnage exported', () => {
        expect(
          check(
            [
              linkedToRowWithNoDateOfExport({
                dateOfExport: '2027-01-14',
                tonnageExported: null
              })
            ],
            BEFORE_2026_CORRECTION_DEADLINE,
            dateOfExportAlwaysRequired
          ).map(({ context }) => [
            context?.location?.header,
            context?.errorCode
          ])
        ).toStrictEqual([
          ['DATE_OF_EXPORT', VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA]
        ])
      })

      it('keeps the missing data error on the other blank columns', () => {
        expect(
          check(
            [
              linkedToRowWithNoDateOfExport({
                dateOfExport: '2027-01-14',
                netWeight: null
              })
            ],
            BEFORE_2026_CORRECTION_DEADLINE,
            schemas
          ).map(({ context }) => [
            context?.location?.header,
            context?.errorCode
          ])
        ).toStrictEqual([
          [
            'DATE_OF_EXPORT',
            VALIDATION_CODE.PREVIOUS_YEAR_ROW_EXPORTED_WITHOUT_DATE
          ],
          ['NET_WEIGHT', VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_DATA]
        ])
      })
    })
  })

  describe('a linked row with a received date whose previous year row is refused', () => {
    const RECEIVED_DATE_CELL = {
      row: 8,
      rowId: '1001',
      column: 'F',
      header: 'DATE_RECEIVED_BY_OSR'
    }

    /**
     * @param {{
     *   previousYear: Record<string, unknown>,
     *   suppliedFields?: string[],
     *   wasteRefused?: string | null
     * }} row
     */
    const receivedRow = ({ previousYear, suppliedFields = [], wasteRefused }) =>
      filledInRow({
        dateOfExport: '2026-11-01',
        suppliedFields: [
          'DATE_OF_EXPORT',
          'DATE_RECEIVED_BY_OSR',
          ...suppliedFields
        ],
        dateReceivedByOsr: '2027-01-06',
        wasteRefused,
        previousYearCompletion: previousYear
      })

    /**
     * @param {string} errorCode
     * @param {unknown} [actual]
     */
    const receivedDateIssue = (errorCode, actual = '2027-01-06') =>
      previousYearLinkIssue(RECEIVED_DATE_CELL, {
        errorCode,
        actual,
        previousYearRowId: '1500'
      })

    it('rejects it on the received date while the previous year can still be corrected', () => {
      expect(
        check([receivedRow({ previousYear: { WAS_THE_WASTE_REFUSED: 'Yes' } })])
      ).toStrictEqual([
        receivedDateIssue(VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED)
      ])
    })

    it.for([
      {
        description: 'the open-year code on the last correction day',
        createdAt: '2027-02-27T23:59:59.000Z',
        errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED
      },
      {
        description: 'the closed-year code the day after',
        createdAt: '2027-02-28T00:00:00.000Z',
        errorCode: VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED_CLOSED
      }
    ])('uses $description', ({ createdAt, errorCode }) => {
      expect(
        check(
          [receivedRow({ previousYear: { WAS_THE_WASTE_REFUSED: 'Yes' } })],
          { ...BEFORE_2026_CORRECTION_DEADLINE, createdAt: new Date(createdAt) }
        )
      ).toStrictEqual([receivedDateIssue(errorCode)])
    })

    it('accepts a received date on a linked row whose previous year row is stopped', () => {
      expect(
        check([receivedRow({ previousYear: { WAS_THE_WASTE_STOPPED: 'Yes' } })])
      ).toStrictEqual([])
    })

    it('rejects a previous year row both refused and stopped', () => {
      expect(
        check([
          receivedRow({
            previousYear: {
              WAS_THE_WASTE_REFUSED: 'Yes',
              WAS_THE_WASTE_STOPPED: 'Yes'
            }
          })
        ])
      ).toStrictEqual([
        receivedDateIssue(VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED)
      ])
    })

    it('rejects a previous year answer the linked row repeats, in any case', () => {
      expect(
        check([
          receivedRow({
            previousYear: { WAS_THE_WASTE_REFUSED: 'YES' },
            suppliedFields: ['WAS_THE_WASTE_REFUSED'],
            wasteRefused: ' yes '
          })
        ])
      ).toStrictEqual([
        receivedDateIssue(VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED)
      ])
    })

    it('rejects a received date taken from the previous year row', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: {
              WAS_THE_WASTE_REFUSED: 'Yes',
              DATE_RECEIVED_BY_OSR: '2027-01-06'
            }
          })
        ])
      ).toStrictEqual([
        receivedDateIssue(VALIDATION_CODE.PREVIOUS_YEAR_ROW_REFUSED, null)
      ])
    })

    it('accepts the linked row once it answers No, after the correction deadline', () => {
      expect(
        check(
          [
            receivedRow({
              previousYear: { WAS_THE_WASTE_REFUSED: 'Yes' },
              suppliedFields: ['WAS_THE_WASTE_REFUSED'],
              wasteRefused: 'No'
            })
          ],
          AFTER_2026_CORRECTION_DEADLINE
        )
      ).toStrictEqual([])
    })

    it('leaves a linked row that answers No to the different-value rule, before the correction deadline', () => {
      expect(
        check([
          receivedRow({
            previousYear: { WAS_THE_WASTE_REFUSED: 'Yes' },
            suppliedFields: ['WAS_THE_WASTE_REFUSED'],
            wasteRefused: 'No'
          })
        ]).map(({ context }) => context?.errorCode)
      ).toStrictEqual([VALIDATION_CODE.PREVIOUS_YEAR_ROW_VALUE_DIFFERS])
    })

    it('leaves a refusal only the linked row records to the missing refusal rule', () => {
      expect(
        check([
          receivedRow({
            previousYear: { WAS_THE_WASTE_REFUSED: 'No' },
            suppliedFields: ['WAS_THE_WASTE_REFUSED'],
            wasteRefused: 'Yes'
          })
        ]).map(({ context }) => context?.errorCode)
      ).toStrictEqual([
        VALIDATION_CODE.PREVIOUS_YEAR_ROW_MISSING_REFUSED_OR_STOPPED
      ])
    })

    it('accepts a linked row with no received date', () => {
      expect(
        check([
          filledInRow({
            dateOfExport: '2026-11-01',
            previousYearCompletion: { WAS_THE_WASTE_REFUSED: 'Yes' }
          })
        ])
      ).toStrictEqual([])
    })

    it('ignores a table that does not record loads received overseas', () => {
      expect(
        check(
          [receivedRow({ previousYear: { WAS_THE_WASTE_REFUSED: 'Yes' } })],
          BEFORE_2026_CORRECTION_DEADLINE,
          {
            LOADS: {
              ...tableSchemas.LOADS,
              linking: LINKING_WITHOUT_RECEIVED_OVERSEAS
            }
          }
        )
      ).toStrictEqual([])
    })
  })

  it('ignores a table that does not link years', () => {
    expect(
      checkCrossYearRules({
        parsed: {
          meta: {},
          data: {
            LOADS: {
              location: { sheet: 'Exported', row: 7, column: 'B' },
              headers: HEADERS,
              rows: [unmatchedRow({ previousYearRowId: 1888 })]
            }
          }
        },
        tableSchemas: {
          LOADS: {
            rowIdField: 'ROW_ID',
            wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
            validationSchema: tableSchemas.LOADS.validationSchema
          }
        },
        options: BEFORE_2026_CORRECTION_DEADLINE,
        previousSubmission: null
      }).issues.getAllIssues()
    ).toStrictEqual([])
  })

  it('ignores a table it has no schema for', () => {
    expect(
      checkCrossYearRules({
        parsed: {
          meta: {},
          data: {
            UNKNOWN: {
              location: { sheet: 'Other', row: 1, column: 'A' },
              headers: HEADERS,
              rows: [filledInRow({ dateOfExport: '2026-12-28' })]
            }
          }
        },
        tableSchemas,
        options: BEFORE_2026_CORRECTION_DEADLINE,
        previousSubmission: null
      }).issues.getAllIssues()
    ).toStrictEqual([])
  })
})

describe('linked rows', () => {
  it('gives where each row naming a previous year row sits, found or not, and only in tables that link years', () => {
    const unlinkedRow = { rowNumber: 10, values: rowOf({ ROW_ID: 1003 }) }
    const headerDescriptionRow = {
      rowNumber: 7,
      values: rowOf({
        ROW_ID: `${SKIP_HEADER_ROW_TEXT} (auto-generated)`,
        PREVIOUS_YEAR_ROW_ID: 'Previous year row ID'
      }),
      previousYearLink: /** @type {const} */ ({
        status: PREVIOUS_YEAR_LINK_STATUS.NOT_FOUND,
        previousYearRowId: 'Previous year row ID'
      })
    }
    const section = (rows) => ({
      location: { sheet: 'Exported', row: 6, column: 'B' },
      headers: HEADERS,
      rows
    })

    expect(
      checkCrossYearRules({
        parsed: {
          meta: {},
          data: {
            LOADS: section([
              headerDescriptionRow,
              filledInRow({ rowNumber: 8, dateOfExport: '2027-01-04' }),
              unmatchedRow({ rowNumber: 9, previousYearRowId: 9999 }),
              unlinkedRow
            ]),
            SENT_ON: section([
              unmatchedRow({ rowNumber: 8, previousYearRowId: 1500 })
            ])
          }
        },
        tableSchemas: {
          ...tableSchemas,
          SENT_ON: { ...tableSchemas.LOADS, linking: undefined }
        },
        options: BEFORE_2026_CORRECTION_DEADLINE,
        previousSubmission: null
      }).linkedRows
    ).toEqual([
      { table: 'LOADS', row: 8 },
      { table: 'LOADS', row: 9 }
    ])
  })

  describe('a linked row that corrects the previous year row after the correction deadline', () => {
    it('lists the row with each column it gives differently that the operator is told about', () => {
      expect(
        correctedRows([
          filledInRow({
            dateOfExport: '2026-11-01',
            interimSite: 'Yes',
            suppliedFields: ['DATE_OF_EXPORT', INTERIM_SITE]
          })
        ])
      ).toStrictEqual([
        {
          wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
          rowId: '1001',
          previousYearRowId: '1500',
          fields: [{ field: INTERIM_SITE }]
        }
      ])
    })

    it.each([
      {
        description: 'the last correction day',
        createdAt: '2027-02-27T23:59:59.000Z',
        expected: 0
      },
      {
        description: 'the day after it',
        createdAt: '2027-02-28T00:00:00.000Z',
        expected: 1
      }
    ])(
      'lists it from the day after the last correction day, not on $description',
      ({ createdAt, expected }) => {
        expect(
          correctedRows(
            [
              filledInRow({
                dateOfExport: '2026-11-01',
                interimSite: 'Yes',
                suppliedFields: ['DATE_OF_EXPORT', INTERIM_SITE]
              })
            ],
            {
              ...BEFORE_2026_CORRECTION_DEADLINE,
              createdAt: new Date(createdAt)
            }
          )
        ).toHaveLength(expected)
      }
    )

    it('does not list a row that leaves the column blank', () => {
      expect(
        correctedRows([filledInRow({ dateOfExport: '2026-11-01' })])
      ).toStrictEqual([])
    })

    it('does not list a row that repeats the previous year value', () => {
      expect(
        correctedRows([
          filledInRow({
            dateOfExport: '2026-11-01',
            interimSite: 'No',
            suppliedFields: ['DATE_OF_EXPORT', INTERIM_SITE]
          })
        ])
      ).toStrictEqual([])
    })

    it('does not list a row that fills in a column the previous year row left blank', () => {
      expect(
        correctedRows([
          filledInRow({
            dateOfExport: '2026-11-01',
            interimSite: 'Yes',
            suppliedFields: ['DATE_OF_EXPORT', INTERIM_SITE],
            previousYearCompletion: { [INTERIM_SITE]: null }
          })
        ])
      ).toStrictEqual([])
    })

    it('does not list a column the operator is not told about, even when given differently', () => {
      expect(
        correctedRows([filledInRow({ dateOfExport: '2026-12-15' })])
      ).toStrictEqual([])
    })

    it('does not list a row whose previous year row is not found', () => {
      expect(
        correctedRows([unmatchedRow({ previousYearRowId: 9999 })])
      ).toStrictEqual([])
    })

    it('does not list a linked row with no row ID', () => {
      expect(
        correctedRows([
          filledInRow({
            rowId: null,
            dateOfExport: '2026-11-01',
            interimSite: 'Yes',
            suppliedFields: ['DATE_OF_EXPORT', INTERIM_SITE]
          })
        ])
      ).toStrictEqual([])
    })
  })
})
