import { toYear } from '#common/helpers/dates/year.js'
import { MAX_PREVIOUS_YEAR_CORRECTED_ROWS } from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js'
import { tableSchemasOf } from '#summary-logs/domain/table-schemas/index.js'
import { WASTE_RECORD_TYPE, recordKey } from '#waste-records/index.js'

import { partialMock } from '#test/type-helpers.js'

import { previousYearCorrectionsAfterDeadlineOf } from './previous-year-corrections-after-deadline.js'
import { RECORD_CHANGE } from './record-change.js'

/** @import { PreviousYearCorrectedRow } from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js' */
/** @import { WasteRecordType, WasteRecordState } from '#waste-records/index.js' */
/** @import { ValidatedWasteRecord } from './transform-from-summary-log.js' */
/** @import { RecordChange } from './record-change.js' */

const INTERIM_SITE = 'DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE'

const ACCREDITED_EXPORTER = {
  tableSchemas: tableSchemasOf(toYear(2027), 'EXPORTER')
}

/**
 * @param {string} rowId
 * @param {WasteRecordType} [wasteRecordType]
 * @returns {PreviousYearCorrectedRow}
 */
const correctedRow = (rowId, wasteRecordType = WASTE_RECORD_TYPE.EXPORTED) => ({
  wasteRecordType,
  rowId,
  previousYearRowId: String(Number(rowId) + 500),
  fields: [{ field: INTERIM_SITE }]
})

/**
 * @param {string} rowId
 * @param {Record<string, unknown>} data
 * @param {WasteRecordType} [wasteRecordType]
 * @returns {ValidatedWasteRecord}
 */
const wasteRecord = (
  rowId,
  data,
  wasteRecordType = WASTE_RECORD_TYPE.EXPORTED
) => partialMock({ record: { type: wasteRecordType, rowId, data } })

/**
 * Submitted linked to the same previous year row as {@link correctedRow},
 * unless told otherwise.
 *
 * @param {string} rowId
 * @param {Record<string, unknown>} data
 * @param {{ previousYearRowId?: string | null }} [link]
 * @returns {[string, WasteRecordState]}
 */
const submitted = (
  rowId,
  data,
  { previousYearRowId = String(Number(rowId) + 500) } = {}
) => [
  recordKey(WASTE_RECORD_TYPE.EXPORTED, rowId),
  partialMock({
    rowId,
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    data,
    ...(previousYearRowId !== null && {
      link: {
        year: toYear(2026),
        rowId: previousYearRowId,
        rowStateId: `row-state-${previousYearRowId}`,
        suppliedFields: [INTERIM_SITE]
      }
    })
  })
]

/**
 * @param {{
 *   wasteRecords: ValidatedWasteRecord[],
 *   rowsCorrectedAfterDeadline: PreviousYearCorrectedRow[],
 *   submittedRowStates?: [string, WasteRecordState][],
 *   recordChanges?: Map<string, RecordChange> | null,
 *   classificationContext?: { tableSchemas: ReturnType<typeof tableSchemasOf> }
 * }} params
 */
const correctionsOf = ({
  wasteRecords,
  rowsCorrectedAfterDeadline,
  submittedRowStates = [],
  recordChanges = new Map([['exported:1001', RECORD_CHANGE.ADDED]]),
  classificationContext = ACCREDITED_EXPORTER
}) =>
  previousYearCorrectionsAfterDeadlineOf({
    summaryLogYear: toYear(2027),
    classificationContext,
    recordChanges,
    submittedRowStatesByKey: new Map(submittedRowStates),
    wasteRecords,
    rowsCorrectedAfterDeadline
  })

describe('previousYearCorrectionsAfterDeadlineOf', () => {
  it('lists every corrected column on a row new to the log', () => {
    expect(
      correctionsOf({
        wasteRecords: [wasteRecord('1001', { [INTERIM_SITE]: 'Yes' })],
        rowsCorrectedAfterDeadline: [correctedRow('1001')]
      })
    ).toStrictEqual({
      previousYear: 2026,
      count: 1,
      rows: [correctedRow('1001')]
    })
  })

  it('lists a column on a row already submitted when its value has changed since', () => {
    expect(
      correctionsOf({
        wasteRecords: [wasteRecord('1001', { [INTERIM_SITE]: 'Yes' })],
        rowsCorrectedAfterDeadline: [correctedRow('1001')],
        submittedRowStates: [submitted('1001', { [INTERIM_SITE]: 'No' })]
      })?.rows
    ).toStrictEqual([correctedRow('1001')])
  })

  it('does not list a column the latest submitted log already holds, when only another column changed', () => {
    expect(
      correctionsOf({
        wasteRecords: [
          wasteRecord('1001', {
            [INTERIM_SITE]: 'Yes',
            YOUR_REFERENCE: 'REF-2'
          })
        ],
        rowsCorrectedAfterDeadline: [correctedRow('1001')],
        submittedRowStates: [
          submitted('1001', { [INTERIM_SITE]: 'Yes', YOUR_REFERENCE: 'REF-1' })
        ]
      })
    ).toStrictEqual({ previousYear: 2026, count: 0, rows: [] })
  })

  it.each([
    { kind: 'submitted with no link', previousYearRowId: null },
    { kind: 'submitted linked to another 2026 row', previousYearRowId: '1600' }
  ])(
    'lists a column whose value has not changed on a row $kind',
    ({ previousYearRowId }) => {
      expect(
        correctionsOf({
          wasteRecords: [wasteRecord('1001', { [INTERIM_SITE]: 'Yes' })],
          rowsCorrectedAfterDeadline: [correctedRow('1001')],
          submittedRowStates: [
            submitted('1001', { [INTERIM_SITE]: 'Yes' }, { previousYearRowId })
          ]
        })?.rows
      ).toStrictEqual([correctedRow('1001')])
    }
  )

  it('does not list a row this upload does not correct', () => {
    expect(
      correctionsOf({
        wasteRecords: [
          wasteRecord('1001', { [INTERIM_SITE]: 'Yes' }),
          wasteRecord('1002', { [INTERIM_SITE]: 'No' })
        ],
        rowsCorrectedAfterDeadline: [correctedRow('1001')]
      })?.rows.map(({ rowId }) => rowId)
    ).toStrictEqual(['1001'])
  })

  it('tells apart rows with the same row ID on different worksheets', () => {
    expect(
      correctionsOf({
        wasteRecords: [
          wasteRecord(
            '1001',
            { [INTERIM_SITE]: 'Yes' },
            WASTE_RECORD_TYPE.SENT_ON
          )
        ],
        rowsCorrectedAfterDeadline: [correctedRow('1001')]
      })?.rows
    ).toStrictEqual([])
  })

  it('orders rows by worksheet, then by row ID as a number', () => {
    expect(
      correctionsOf({
        wasteRecords: [
          wasteRecord('10000', {}),
          wasteRecord('9999', {}),
          wasteRecord('1001', {}, WASTE_RECORD_TYPE.RECEIVED)
        ],
        rowsCorrectedAfterDeadline: [
          correctedRow('10000'),
          correctedRow('9999'),
          correctedRow('1001', WASTE_RECORD_TYPE.RECEIVED)
        ]
      })?.rows.map(({ rowId }) => rowId)
    ).toStrictEqual(['9999', '10000', '1001'])
  })

  it('keeps the first rows up to the cap and counts them all', () => {
    const total = MAX_PREVIOUS_YEAR_CORRECTED_ROWS + 1
    const rowIds = Array.from({ length: total }, (_, index) =>
      String(1001 + index)
    )

    const corrections = correctionsOf({
      wasteRecords: rowIds.map((rowId) => wasteRecord(rowId, {})),
      rowsCorrectedAfterDeadline: rowIds.map((rowId) => correctedRow(rowId))
    })

    expect(corrections?.count).toBe(total)
    expect(corrections?.rows).toHaveLength(MAX_PREVIOUS_YEAR_CORRECTED_ROWS)
  })

  it('is null when the upload was not compared with the submitted log', () => {
    expect(
      correctionsOf({
        wasteRecords: [wasteRecord('1001', { [INTERIM_SITE]: 'Yes' })],
        rowsCorrectedAfterDeadline: [correctedRow('1001')],
        recordChanges: null
      })
    ).toBeNull()
  })

  it('is null for a registered-only exporter, whose template tells of no correction after the deadline', () => {
    expect(
      correctionsOf({
        wasteRecords: [],
        rowsCorrectedAfterDeadline: [],
        classificationContext: {
          tableSchemas: tableSchemasOf(toYear(2027), 'EXPORTER_REGISTERED_ONLY')
        }
      })
    ).toBeNull()
  })

  it('is null for a 2026 template, which links no years', () => {
    expect(
      correctionsOf({
        wasteRecords: [],
        rowsCorrectedAfterDeadline: [],
        classificationContext: {
          tableSchemas: tableSchemasOf(toYear(2026), 'EXPORTER')
        }
      })
    ).toBeNull()
  })
})
