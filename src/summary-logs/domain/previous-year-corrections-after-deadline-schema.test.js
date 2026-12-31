import { previousYearCorrectionsAfterDeadlineSchema } from './previous-year-corrections-after-deadline-schema.js'

const row = (wasteRecordType, rowId) => ({
  wasteRecordType,
  rowId,
  previousYearRowId: `previous-${rowId}`,
  fields: [{ field: 'DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE' }]
})

const corrections = (rows) => ({ previousYear: 2026, count: rows.length, rows })

describe('previousYearCorrectionsAfterDeadlineSchema', () => {
  it('accepts a check that found nothing', () => {
    expect(
      previousYearCorrectionsAfterDeadlineSchema.validate(corrections([])).error
    ).toBeUndefined()
  })

  it('accepts the same row ID on two worksheets', () => {
    expect(
      previousYearCorrectionsAfterDeadlineSchema.validate(
        corrections([row('exported', '1001'), row('sentOn', '1001')])
      ).error
    ).toBeUndefined()
  })

  it('caps the number of listed rows', () => {
    const tooMany = Array.from({ length: 101 }, (_, i) =>
      row('exported', `${i}`)
    )

    const { error } = previousYearCorrectionsAfterDeadlineSchema.validate(
      corrections(tooMany)
    )

    expect(error?.message).toMatch(/must contain less than or equal to 100/)
  })

  it('rejects the same row listed twice', () => {
    const { error } = previousYearCorrectionsAfterDeadlineSchema.validate(
      corrections([row('exported', '1001'), row('exported', '1001')])
    )

    expect(error?.message).toMatch(/contains a duplicate value/)
  })

  it('rejects a row that lists no corrected field', () => {
    const { error } = previousYearCorrectionsAfterDeadlineSchema.validate(
      corrections([{ ...row('exported', '1001'), fields: [] }])
    )

    expect(error?.message).toMatch(/must contain at least 1 items/)
  })
})
