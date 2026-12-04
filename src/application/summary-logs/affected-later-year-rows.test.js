import { toYear } from '#common/helpers/dates/year.js'
import { MAX_AFFECTED_LATER_YEAR_ROWS } from '#domain/summary-logs/affected-later-year-rows-schema.js'
import { WASTE_RECORD_TYPE } from '#domain/waste-records/model.js'
import { recordKey } from '#domain/waste-records/record-key.js'

import { partialMock } from '#test/type-helpers.js'

import {
  affectedLaterYearRowsOf,
  affectedRowsAmong
} from './affected-later-year-rows.js'
import { RECORD_CHANGE } from './record-change.js'

const YEAR = toYear(2026)

/**
 * @param {string} rowId
 * @param {string} linkedRowId
 * @param {import('#domain/waste-records/model.js').WasteRecordType} [wasteRecordType]
 */
const laterYearRow = (
  rowId,
  linkedRowId,
  wasteRecordType = WASTE_RECORD_TYPE.EXPORTED
) => ({
  rowId,
  wasteRecordType,
  processingType: /** @type {const} */ ('EXPORTER'),
  data: {},
  link: {
    year: YEAR,
    rowId: linkedRowId,
    rowStateId: 'id',
    suppliedFields: []
  },
  classification: /** @type {any} */ ({})
})

describe('affectedRowsAmong', () => {
  it('orders rows by table, then by row ID as a number', () => {
    const affected = affectedRowsAmong({
      year: YEAR,
      adjustedKeys: new Set([
        recordKey(WASTE_RECORD_TYPE.EXPORTED, '1500'),
        recordKey(WASTE_RECORD_TYPE.EXPORTED, '1501'),
        recordKey(WASTE_RECORD_TYPE.RECEIVED, '1502')
      ]),
      laterYearRowStates: [
        laterYearRow('10000', '1500'),
        laterYearRow('9999', '1501'),
        laterYearRow('1001', '1502', WASTE_RECORD_TYPE.RECEIVED)
      ]
    })

    expect(affected.rows.map(({ rowId }) => rowId)).toEqual([
      '9999',
      '10000',
      '1001'
    ])
  })

  it('keeps the first rows up to the cap and counts them all', () => {
    const total = MAX_AFFECTED_LATER_YEAR_ROWS + 1
    const rowIds = Array.from({ length: total }, (_, index) =>
      String(1000 + total - index)
    )

    const affected = affectedRowsAmong({
      year: YEAR,
      adjustedKeys: new Set(
        rowIds.map((rowId) => recordKey(WASTE_RECORD_TYPE.EXPORTED, rowId))
      ),
      laterYearRowStates: rowIds.map((rowId) => laterYearRow(rowId, rowId))
    })

    expect(affected.count).toBe(total)
    expect(affected.rows).toHaveLength(MAX_AFFECTED_LATER_YEAR_ROWS)
    expect(affected.rows[0].rowId).toBe('1001')
  })
})

describe('affectedLaterYearRowsOf', () => {
  it('does not look when the upload names no processing type', async () => {
    const affected = await affectedLaterYearRowsOf({
      processingType: undefined,
      recordChanges: new Map([
        [recordKey(WASTE_RECORD_TYPE.EXPORTED, '1500'), RECORD_CHANGE.ADJUSTED]
      ]),
      summaryLog: partialMock({ year: YEAR, accreditationNumber: null }),
      organisationReadRepository: partialMock({}),
      ledgerRepository: partialMock({}),
      summaryLogRowStatesRepository: partialMock({})
    })

    expect(affected).toBeNull()
  })
})
