import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  currentUtcYear,
  latestOpenYearGiven,
  nextYear,
  previousYear,
  toYear,
  utcYearOf,
  yearBounds,
  yearsFromTo
} from './year.js'

describe('utcYearOf', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([
    ['a date', new Date('2025-12-31T23:30:00.000Z')],
    ['an ISO string', '2025-12-31']
  ])('reads the year of %s in UTC', (_, date) => {
    expect(utcYearOf(date)).toBe(2025)
  })

  it('reads the year in UTC where the local year has already turned', () => {
    vi.stubEnv('TZ', 'Pacific/Kiritimati')
    const date = new Date('2025-12-31T12:00:00.000Z')

    expect(date.getFullYear()).toBe(2026)
    expect(utcYearOf(date)).toBe(2025)
  })
})

describe('nextYear', () => {
  it('gives the year after', () => {
    expect(nextYear(toYear(2026))).toBe(2027)
  })
})

describe('latestOpenYearGiven', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['this year', false, 2026],
    ['next year, where it is opened early', true, 2027]
  ])('gives %s', (_, openNextYear, year) => {
    expect(
      latestOpenYearGiven(openNextYear, new Date('2026-12-31T23:59:59.999Z'))
    ).toBe(year)
  })

  it('moves on when the year turns', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31') })
    expect(latestOpenYearGiven(false)).toBe(2026)

    vi.setSystemTime(new Date('2027-01-01'))
    expect(latestOpenYearGiven(false)).toBe(2027)
  })
})

describe('previousYear', () => {
  it('gives the year before', () => {
    expect(previousYear(toYear(2027))).toBe(2026)
  })
})

describe('yearsFromTo', () => {
  it('lists every year from the first to the last, both included', () => {
    expect(yearsFromTo(toYear(2024), toYear(2026))).toStrictEqual([
      2024, 2025, 2026
    ])
  })

  it('lists one year when the first is the last', () => {
    expect(yearsFromTo(toYear(2026), toYear(2026))).toStrictEqual([2026])
  })

  it('lists no years when the last comes before the first', () => {
    expect(yearsFromTo(toYear(2026), toYear(2025))).toStrictEqual([])
  })
})

describe('currentUtcYear', () => {
  it('reads the year in UTC', () => {
    expect(currentUtcYear(new Date('2026-01-01T00:30:00.000Z'))).toBe(2026)
  })

  it('defaults to now', () => {
    expect(currentUtcYear()).toBe(new Date().getUTCFullYear())
  })
})

describe('yearBounds', () => {
  it('returns the first and last calendar dates of the year', () => {
    expect(yearBounds(toYear(2026))).toEqual({
      start: '2026-01-01',
      end: '2026-12-31'
    })
  })
})
