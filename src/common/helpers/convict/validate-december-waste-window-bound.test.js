import { convictValidateDecemberWasteWindowBound } from './validate-december-waste-window-bound.js'

describe('#convictValidateDecemberWasteWindowBound', () => {
  test.each(['12-01', '01-31'])('accepts a day "%s"', (value) => {
    expect(() =>
      convictValidateDecemberWasteWindowBound.validate(value)
    ).not.toThrow()
  })

  it('accepts a day at midnight, as overrides gave it before the time was dropped', () => {
    expect(() =>
      convictValidateDecemberWasteWindowBound.validate('12-01T00:00')
    ).not.toThrow()
  })

  describe('29 February (depends on the current year being a leap year)', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('accepts 02-29 when the current year is a leap year', () => {
      vi.setSystemTime(new Date('2028-06-01'))
      expect(() =>
        convictValidateDecemberWasteWindowBound.validate('02-29')
      ).not.toThrow()
    })

    it('rejects 02-29 when the current year is not a leap year', () => {
      vi.setSystemTime(new Date('2026-06-01'))
      expect(() =>
        convictValidateDecemberWasteWindowBound.validate('02-29')
      ).toThrow(/must name a real date/)
    })
  })

  test.each([
    '12-1',
    '1201',
    '12-01T',
    '12-01T09:30',
    '12-01T23:59',
    '12-01 00:00',
    'abc',
    ''
  ])('throws for a malformed day "%s"', (value) => {
    expect(() =>
      convictValidateDecemberWasteWindowBound.validate(value)
    ).toThrow()
  })

  test.each(['13-01', '00-01', '04-31', '09-31'])(
    'throws for a day that does not exist "%s"',
    (value) => {
      expect(() =>
        convictValidateDecemberWasteWindowBound.validate(value)
      ).toThrow(/must name a real date/)
    }
  )
})
