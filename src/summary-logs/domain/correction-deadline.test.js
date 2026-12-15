import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'

import { isStillCorrectable, lastCorrectionDay } from './correction-deadline.js'

const ACCREDITED = false
const REGISTERED_ONLY = true

describe('lastCorrectionDay', () => {
  it.each([
    [2026, ACCREDITED, '2027-02-27'],
    [2027, ACCREDITED, '2028-02-27'],
    [2026, REGISTERED_ONLY, '2027-03-20'],
    [2027, REGISTERED_ONLY, '2028-03-20']
  ])('%i with registered-only %s is %s', (year, registeredOnly, expected) => {
    expect(lastCorrectionDay(toYear(year), registeredOnly)).toBe(expected)
  })
})

describe('isStillCorrectable', () => {
  it.each([
    [ACCREDITED, '2027-01-10T09:00:00.000Z', true],
    [ACCREDITED, '2027-02-27T23:59:59.999Z', true],
    [ACCREDITED, '2027-02-28T00:00:00.000Z', false],
    [REGISTERED_ONLY, '2027-02-28T00:00:00.000Z', true],
    [REGISTERED_ONLY, '2027-03-20T23:59:59.999Z', true],
    [REGISTERED_ONLY, '2027-03-21T00:00:00.000Z', false]
  ])(
    '2026 with registered-only %s corrected at %s is %s',
    (registeredOnly, correctedAt, expected) => {
      expect(
        isStillCorrectable(toYear(2026), registeredOnly, new Date(correctedAt))
      ).toBe(expected)
    }
  )
})
