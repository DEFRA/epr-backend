import { afterAll, beforeAll, beforeEach, onTestFinished, vi } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'

/** @import { Year } from '#common/helpers/dates/year.js' */

const ON_10_JANUARY_2027 = '2027-01-10T09:00:00.000Z'
const ON_15_MARCH_2027 = '2027-03-15T10:00:00.000Z'
const ON_21_MARCH_2027 = '2027-03-21T00:00:00.000Z'

/**
 * Fakes only `Date`, stopped at `instant`, until the test finishes; timers
 * still run.
 *
 * @param {string} instant
 */
export const setTheClockTo = (instant) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(instant))
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

/**
 * Starts a running clock on 1 December of `year`, when all its uploads are
 * open. It runs, not stops, so a later request gets a later timestamp, which
 * the "submitted since" checks between logs and reports need.
 *
 * @param {Year} year
 */
const startTheClockInDecemberOf = (year) => {
  vi.useFakeTimers({
    toFake: ['Date'],
    shouldAdvanceTime: true,
    advanceTimeDelta: 1
  })
  vi.setSystemTime(new Date(`${year}-12-01T12:00:00.000Z`))
}

/**
 * Keeps `year` open for this test, unless the test has set its own clock.
 * Call it from a test or a `beforeEach`.
 *
 * @param {Year} year
 */
export const keepTheClockIn = (year) => {
  if (vi.isFakeTimers()) {
    return
  }
  startTheClockInDecemberOf(year)
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

/**
 * For a describe whose tests use 2026 only as data, without the waste balance
 * environment (which keeps its year open itself). `beforeAll` too, so set-up
 * hooks also run in 2026.
 */
export const keepTheClockIn2026 = () => {
  const startIn2026 = () => startTheClockInDecemberOf(toYear(2026))
  beforeAll(startIn2026)
  beforeEach(startIn2026)
  afterAll(() => {
    vi.useRealTimers()
  })
}

/** 10 January 2027: 2026 and 2027 uploads are both open. */
export const setTheClockBeforeThe2026AccreditedDeadline = () => {
  setTheClockTo(ON_10_JANUARY_2027)
}

/** 15 March 2027: accredited 2026 uploads have closed; registered-only are open. */
export const setTheClockAfterThe2026AccreditedDeadline = () => {
  setTheClockTo(ON_15_MARCH_2027)
}

/** 21 March 2027: all 2026 uploads have closed. */
export const setTheClockAfterThe2026RegisteredOnlyDeadline = () => {
  setTheClockTo(ON_21_MARCH_2027)
}
