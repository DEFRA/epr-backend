import { compareSectionRows } from './row-differences.js'

/** @import { ComparableRow, SectionRules } from './row-differences.js' */
/** @import { WasteRecordType } from '#domain/waste-records/model.js' */

/** @type {SectionRules} */
const RULES = {
  dateField: 'DATE',
  isDatedInPeriod: ({ data }) => data.DATE === 'in',
  countsInReport: ({ data }) => data.TONNAGE > 0,
  countedFields: [
    { rowFields: ['NAME'], kind: 'text' },
    { rowFields: ['TONNAGE'], kind: 'exact' }
  ]
}

/**
 * @param {string} rowId
 * @param {ComparableRow['data']} data
 * @returns {ComparableRow}
 */
const row = (rowId, data) => ({
  rowId,
  wasteRecordType: /** @type {WasteRecordType} */ ('received'),
  data: { DATE: 'in', NAME: 'a', TONNAGE: 1, ...data }
})

describe('compareSectionRows', () => {
  it('lists a row absent from the later submission as removed, with every counted field', () => {
    // A real upload cannot drop a row (SEQUENTIAL_ROW_REMOVED), so this is
    // covered here rather than from uploads.
    const differences = compareSectionRows(RULES, [row('1', {})], [])

    expect(differences).toEqual([
      {
        rowId: '1',
        wasteRecordType: 'received',
        change: 'removed',
        fields: [
          { field: 'NAME', before: 'a', after: null },
          { field: 'TONNAGE', before: 1, after: null }
        ]
      }
    ])
  })

  it('lists a row whose tonnage became countable on the same date as changed', () => {
    const differences = compareSectionRows(
      RULES,
      [row('1', { TONNAGE: 0 })],
      [row('1', { TONNAGE: 5 })]
    )

    expect(differences).toEqual([
      {
        rowId: '1',
        wasteRecordType: 'received',
        change: 'changed',
        fields: [{ field: 'TONNAGE', before: 0, after: 5 }]
      }
    ])
  })

  it('does not list a row that was re-dated into the period but counts for nothing', () => {
    const differences = compareSectionRows(
      RULES,
      [row('1', { DATE: 'out', TONNAGE: 0 })],
      [row('1', { TONNAGE: 0 })]
    )

    expect(differences).toEqual([])
  })

  it('does not list a row that is out of the period on both sides', () => {
    const outside = row('1', { DATE: 'out' })

    expect(compareSectionRows(RULES, [outside], [outside])).toEqual([])
  })

  it('treats blank text as absent', () => {
    const differences = compareSectionRows(
      RULES,
      [row('1', { NAME: '  ' })],
      [row('1', { NAME: undefined })]
    )

    expect(differences).toEqual([])
  })

  it('orders numeric row ids by value and other row ids by text', () => {
    const rowsOf = (/** @type {string[]} */ ...ids) =>
      ids.map((id) => row(id, { TONNAGE: 2 }))

    const ids = (/** @type {string[]} */ list) =>
      compareSectionRows(RULES, [], rowsOf(...list)).map(({ rowId }) => rowId)

    expect([ids(['10', '9']), ids(['b', 'a'])]).toEqual([
      ['9', '10'],
      ['a', 'b']
    ])
  })
})
