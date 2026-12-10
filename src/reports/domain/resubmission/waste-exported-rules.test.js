import { compareSectionRows } from './row-differences.js'
import { toYear } from '#common/helpers/dates/year.js'
import { WASTE_RECORD_TYPE } from '#domain/waste-records/model.js'
import { periodBounds } from '../reporting-period.js'
import { wasteExportedRules } from './waste-exported-rules.js'

/** @import { ComparableRow } from './row-differences.js' */

const JANUARY = periodBounds('monthly', toYear(2026), 1)

/**
 * @param {ComparableRow['data']} data
 * @param {string} [rowId]
 * @returns {ComparableRow}
 */
const exportedRow = (data, rowId = '1') => ({
  rowId,
  wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
  data: {
    DATE_OF_EXPORT: '2026-01-10',
    TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 5,
    ...data
  }
})

describe('wasteExportedRules', () => {
  const rules = wasteExportedRules('EXPORTER', JANUARY)

  it('compares the overseas site by its zero-padded id and treats a missing id as none', () => {
    const differences = compareSectionRows(
      rules,
      [exportedRow({ OSR_ID: 7 }), exportedRow({ OSR_ID: undefined }, '2')],
      [exportedRow({ OSR_ID: '007' }), exportedRow({ OSR_ID: undefined }, '2')]
    )

    expect(differences).toEqual([])
  })

  it('lists a row whose overseas site changed, so an empty result means the rows were compared', () => {
    const differences = compareSectionRows(
      rules,
      [exportedRow({ OSR_ID: 7 })],
      [exportedRow({ OSR_ID: 8 })]
    )

    expect(differences).toEqual([
      {
        rowId: '1',
        wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
        change: 'changed',
        fields: [{ field: 'OSR_ID', before: 7, after: 8 }]
      }
    ])
  })
})
