import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'

import { prnIssuingWindow } from './issuing-window.js'

describe('prnIssuingWindow', () => {
  it('is open on its last day, 31 January 2027', () => {
    expect(
      prnIssuingWindow(toYear(2026), new Date('2027-01-31T23:59:59.999Z'))
    ).toEqual({ status: 'open', period: { to: '2027-01-31' } })
  })

  it('is closed because the deadline has passed from 1 February 2027', () => {
    expect(
      prnIssuingWindow(toYear(2026), new Date('2027-02-01T00:00:00.000Z'))
    ).toEqual({
      status: 'closed',
      reason: 'deadlinePassed',
      period: { to: '2027-01-31' }
    })
  })

  it('is open for 2027 on 1 February 2027, until 31 January 2028', () => {
    expect(
      prnIssuingWindow(toYear(2027), new Date('2027-02-01T00:00:00.000Z'))
    ).toEqual({ status: 'open', period: { to: '2028-01-31' } })
  })
})
