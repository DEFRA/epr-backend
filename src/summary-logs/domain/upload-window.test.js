import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'

import { summaryLogUploadWindow } from './upload-window.js'

const ACCREDITED = false
const REGISTERED_ONLY = true

describe('summaryLogUploadWindow', () => {
  it.each([
    [ACCREDITED, '2027-02-26T12:00:00.000Z', '2027-02-27'],
    [ACCREDITED, '2027-02-27T23:59:59.999Z', '2027-02-27'],
    [REGISTERED_ONLY, '2027-03-19T12:00:00.000Z', '2027-03-20'],
    [REGISTERED_ONLY, '2027-03-20T23:59:59.999Z', '2027-03-20']
  ])(
    'is open for 2026 with registered-only %s when requested at %s, until %s',
    (registeredOnly, requestedAt, to) => {
      expect(
        summaryLogUploadWindow(
          toYear(2026),
          registeredOnly,
          new Date(requestedAt)
        )
      ).toEqual({ status: 'open', period: { to } })
    }
  )

  it.each([
    [ACCREDITED, '2027-02-28T00:00:00.000Z', '2027-02-27'],
    [REGISTERED_ONLY, '2027-03-21T00:00:00.000Z', '2027-03-20']
  ])(
    'closes for 2026 with registered-only %s when requested at %s, the day after %s',
    (registeredOnly, requestedAt, to) => {
      expect(
        summaryLogUploadWindow(
          toYear(2026),
          registeredOnly,
          new Date(requestedAt)
        )
      ).toEqual({ status: 'closed', reason: 'deadlinePassed', period: { to } })
    }
  )

  it('keeps the registered-only window open after the accredited one closes', () => {
    const requestedAt = new Date('2027-03-01T09:00:00.000Z')

    expect(
      summaryLogUploadWindow(toYear(2026), ACCREDITED, requestedAt).status
    ).toBe('closed')
    expect(
      summaryLogUploadWindow(toYear(2026), REGISTERED_ONLY, requestedAt).status
    ).toBe('open')
  })

  it('is open for the next year on the day after the previous year closes', () => {
    expect(
      summaryLogUploadWindow(
        toYear(2027),
        ACCREDITED,
        new Date('2027-02-28T00:00:00.000Z')
      )
    ).toEqual({ status: 'open', period: { to: '2028-02-27' } })
  })
})
