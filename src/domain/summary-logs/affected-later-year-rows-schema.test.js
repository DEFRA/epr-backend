import { affectedLaterYearRowsSchema } from './affected-later-year-rows-schema.js'

const row = (wasteRecordType, rowId) => ({
  wasteRecordType,
  rowId,
  link: { rowId: `previous-${rowId}` }
})

const affected = (rows) => ({ year: 2027, count: rows.length, rows })

describe('affectedLaterYearRowsSchema', () => {
  it('accepts a check that found nothing', () => {
    expect(
      affectedLaterYearRowsSchema.validate(affected([])).error
    ).toBeUndefined()
  })

  it('caps the number of listed rows', () => {
    const tooMany = Array.from({ length: 101 }, (_, i) =>
      row('exported', `${i}`)
    )

    const { error } = affectedLaterYearRowsSchema.validate(affected(tooMany))

    expect(error?.message).toMatch(/must contain less than or equal to 100/)
  })

  it('rejects the same row listed twice', () => {
    const { error } = affectedLaterYearRowsSchema.validate(
      affected([row('exported', '2001'), row('exported', '2001')])
    )

    expect(error?.message).toMatch(/contains a duplicate value/)
  })

  it('accepts the same row ID in different tables', () => {
    const { error } = affectedLaterYearRowsSchema.validate(
      affected([row('exported', '2001'), row('sentOn', '2001')])
    )

    expect(error).toBeUndefined()
  })
})
