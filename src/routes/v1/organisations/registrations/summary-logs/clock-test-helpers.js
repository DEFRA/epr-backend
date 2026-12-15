import { afterAll, beforeAll, beforeEach, onTestFinished, vi } from 'vitest'

const ON_1_DECEMBER_2026 = '2026-12-01T12:00:00.000Z'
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

const startTheClockOn1December2026 = () => {
  vi.useFakeTimers({
    toFake: ['Date'],
    shouldAdvanceTime: true,
    advanceTimeDelta: 1
  })
  vi.setSystemTime(new Date(ON_1_DECEMBER_2026))
}

/**
 * For a describe whose tests use 2026 only as data: the clock runs from
 * 1 December 2026, so 2026 uploads stay open whatever today's date is.
 */
export const keepTheClockIn2026 = () => {
  beforeAll(startTheClockOn1December2026)
  beforeEach(startTheClockOn1December2026)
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
