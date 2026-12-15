import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'

import { assertSummaryLogUploadsOpen } from './uploads-closed.js'

const ACCREDITED_2026 = {
  year: toYear(2026),
  accreditationNumber: toAccreditationNumber('ACC500123')
}
const REGISTERED_ONLY_2026 = { year: toYear(2026), accreditationNumber: null }

/** @param {string} requestedAt */
const requestOn = (requestedAt) => vi.setSystemTime(new Date(requestedAt))

describe('assertSummaryLogUploadsOpen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('allows an accredited 2026 upload on 27 February 2027', () => {
    requestOn('2027-02-27T23:59:59.999Z')

    expect(() => assertSummaryLogUploadsOpen(ACCREDITED_2026)).not.toThrow()
  })

  it('refuses an accredited 2026 upload from 28 February 2027 with 409 summary-log-uploads-closed', () => {
    requestOn('2027-02-28T00:00:00.000Z')

    expect(() => assertSummaryLogUploadsOpen(ACCREDITED_2026)).toThrow(
      expect.objectContaining({
        output: expect.objectContaining({ statusCode: 409 }),
        data: {
          errors: [
            {
              status: '409',
              code: 'summary-log-uploads-closed',
              title: 'Summary log uploads for this year have closed',
              meta: {
                reason: 'deadlinePassed',
                period: { to: '2027-02-27' }
              }
            }
          ]
        }
      })
    )
  })

  it('allows a registered-only 2026 upload after the accredited deadline, until 20 March 2027', () => {
    requestOn('2027-03-20T23:59:59.999Z')

    expect(() =>
      assertSummaryLogUploadsOpen(REGISTERED_ONLY_2026)
    ).not.toThrow()
  })

  it('refuses a registered-only 2026 upload from 21 March 2027, giving its own last day', () => {
    requestOn('2027-03-21T00:00:00.000Z')

    expect(() => assertSummaryLogUploadsOpen(REGISTERED_ONLY_2026)).toThrow(
      expect.objectContaining({
        data: {
          errors: [
            expect.objectContaining({
              meta: {
                reason: 'deadlinePassed',
                period: { to: '2027-03-20' }
              }
            })
          ]
        }
      })
    )
  })
})
