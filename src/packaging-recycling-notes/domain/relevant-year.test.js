import { toYear } from '#common/helpers/dates/year.js'
import { describe, it, expect } from 'vitest'

import {
  isBeforeRelevantYearCloses,
  closingOfRelevantYear
} from './relevant-year.js'

/** @import { Year } from '#common/helpers/dates/year.js' */

describe('isBeforeRelevantYearCloses', () => {
  it.each([
    ['well inside the window', '2026-06-01T00:00:00.000Z', true],
    [
      'midnight at the start of the deadline day',
      '2027-01-31T00:00:00.000Z',
      true
    ],
    ['the last instant before 23:30', '2027-01-31T23:29:59.999Z', true],
    ['exactly 23:30', '2027-01-31T23:30:00.000Z', false],
    ['well after the deadline', '2027-03-01T00:00:00.000Z', false]
  ])('%s -> %s', (_label, isoNow, expected) => {
    expect(isBeforeRelevantYearCloses(toYear(2026), new Date(isoNow))).toBe(
      expected
    )
  })

  it('holds across a leap year boundary', () => {
    expect(
      isBeforeRelevantYearCloses(
        toYear(2027),
        new Date('2028-01-31T23:29:59.999Z')
      )
    ).toBe(true)
    expect(
      isBeforeRelevantYearCloses(
        toYear(2027),
        new Date('2028-01-31T23:30:00.000Z')
      )
    ).toBe(false)
  })

  it('throws for a non-finite relevant year', () => {
    const now = new Date('2026-06-01T00:00:00.000Z')
    expect(() => isBeforeRelevantYearCloses(toYear(NaN), now)).toThrow(
      TypeError
    )
    expect(() =>
      isBeforeRelevantYearCloses(
        /** @type {Year} */ (/** @type {*} */ (undefined)),
        now
      )
    ).toThrow(TypeError)
    expect(() =>
      isBeforeRelevantYearCloses(
        /** @type {Year} */ (/** @type {*} */ (null)),
        now
      )
    ).toThrow(TypeError)
  })
})

describe('closingOfRelevantYear', () => {
  it('closes at 23:30 on 31 January of the following year', () => {
    expect(closingOfRelevantYear(toYear(2026))).toEqual({
      to: '2027-01-31',
      closesAt: '2027-01-31T23:30:00.000Z'
    })
  })
})
