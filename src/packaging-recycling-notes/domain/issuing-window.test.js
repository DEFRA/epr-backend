import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'

import {
  isIssuingWindowOpen,
  isRegulatorCancellable,
  issuingWindowClosedFailure,
  issuingWindowClosedFailureFor,
  issuingWindowRefusal,
  prnIssuingWindow
} from './issuing-window.js'
import { PRN_ACTOR, PRN_STATUS } from './model.js'
import { RelevantYearWindowExpiredError } from './relevant-year.js'

const LAST_INSTANT = new Date('2027-01-31T23:29:59.999Z')
const CLOSED = new Date('2027-01-31T23:30:00.000Z')

describe('prnIssuingWindow', () => {
  it('is open until 23:30 on 31 January 2027', () => {
    expect(
      prnIssuingWindow(toYear(2026), new Date('2027-01-31T23:29:59.999Z'))
    ).toEqual({
      status: 'open',
      period: { to: '2027-01-31', closesAt: '2027-01-31T23:30:00.000Z' }
    })
  })

  it('is closed because the deadline has passed from 23:30 on 31 January 2027', () => {
    expect(
      prnIssuingWindow(toYear(2026), new Date('2027-01-31T23:30:00.000Z'))
    ).toEqual({
      status: 'closed',
      reason: 'deadlinePassed',
      period: { to: '2027-01-31', closesAt: '2027-01-31T23:30:00.000Z' }
    })
  })

  it('is open for 2027 once 2026 closes, until 23:30 on 31 January 2028', () => {
    expect(
      prnIssuingWindow(toYear(2027), new Date('2027-01-31T23:30:00.000Z'))
    ).toEqual({
      status: 'open',
      period: { to: '2028-01-31', closesAt: '2028-01-31T23:30:00.000Z' }
    })
  })
})

describe('issuingWindowRefusal', () => {
  const writesThatClose = [
    {
      description:
        'creating, raising, discarding or cancelling by the reprocessor or exporter',
      actor: PRN_ACTOR.REPROCESSOR_EXPORTER
    },
    {
      description:
        'issuing, deleting or confirming a cancellation by the signatory',
      actor: PRN_ACTOR.SIGNATORY
    },
    {
      description: 'cancelling by a regulator',
      actor: PRN_ACTOR.SERVICE_MAINTAINER
    }
  ]

  it.for(writesThatClose)(
    'should allow $description until 23:30 on 31 January after the year',
    ({ actor }) => {
      expect(
        issuingWindowRefusal({
          accreditationYear: toYear(2026),
          actor,
          now: LAST_INSTANT
        })
      ).toBeUndefined()
    }
  )

  it.for(writesThatClose)(
    'should refuse $description once the year has closed',
    ({ actor }) => {
      const refusal = issuingWindowRefusal({
        accreditationYear: toYear(2026),
        actor,
        now: CLOSED
      })

      expect(refusal).toBeInstanceOf(RelevantYearWindowExpiredError)
      expect(refusal?.relevantYear).toBe(2026)
    }
  )

  it("should leave the producer's accept and reject open after the year has closed", () => {
    expect(
      issuingWindowRefusal({
        accreditationYear: toYear(2026),
        actor: PRN_ACTOR.PRODUCER,
        now: CLOSED
      })
    ).toBeUndefined()
  })

  it('should leave a 2027 write open once 2026 has closed', () => {
    expect(
      issuingWindowRefusal({
        accreditationYear: toYear(2027),
        actor: PRN_ACTOR.SIGNATORY,
        now: CLOSED
      })
    ).toBeUndefined()
  })
})

describe('isIssuingWindowOpen', () => {
  it.for([
    { now: LAST_INSTANT, open: true },
    { now: CLOSED, open: false }
  ])('should be $open at $now', ({ now, open }) => {
    expect(isIssuingWindowOpen(toYear(2026), now)).toBe(open)
  })
})

describe('isRegulatorCancellable', () => {
  it.for([PRN_STATUS.ACCEPTED, PRN_STATUS.AWAITING_ACCEPTANCE])(
    'should be true for %s within the window',
    (status) => {
      expect(isRegulatorCancellable(status, toYear(2026), LAST_INSTANT)).toBe(
        true
      )
    }
  )

  it.for([PRN_STATUS.ACCEPTED, PRN_STATUS.AWAITING_ACCEPTANCE])(
    'should be false for %s once the year has closed',
    (status) => {
      expect(isRegulatorCancellable(status, toYear(2026), CLOSED)).toBe(false)
    }
  )

  it.for([
    PRN_STATUS.DRAFT,
    PRN_STATUS.AWAITING_AUTHORISATION,
    PRN_STATUS.AWAITING_CANCELLATION,
    PRN_STATUS.CANCELLED,
    PRN_STATUS.DELETED,
    PRN_STATUS.DISCARDED
  ])('should be false for %s regardless of the year', (status) => {
    expect(
      isRegulatorCancellable(
        status,
        toYear(2000),
        new Date('2099-01-01T00:00:00.000Z')
      )
    ).toBe(false)
  })
})

describe('issuingWindowClosedFailure', () => {
  it('should be a 409 with code relevant-year-closed, reason deadlinePassed and the last day', () => {
    const failure = issuingWindowClosedFailure(
      new RelevantYearWindowExpiredError(toYear(2026)),
      'accreditationNumber=ACC-1'
    )

    expect(failure.output.statusCode).toBe(409)
    expect(failure.data.errors).toEqual([
      {
        status: '409',
        code: 'relevant-year-closed',
        title: 'PRN issuing for this year has closed',
        meta: {
          reason: 'deadlinePassed',
          period: { to: '2027-01-31', closesAt: '2027-01-31T23:30:00.000Z' }
        }
      }
    ])
  })

  it('should carry the code and what was refused for the log line', () => {
    const failure = issuingWindowClosedFailure(
      new RelevantYearWindowExpiredError(toYear(2026)),
      'accreditationNumber=ACC-1'
    )

    expect(failure.code).toBe('relevant-year-closed')
    expect(failure.event).toEqual({
      action: 'request_failure',
      reason: 'accreditationNumber=ACC-1 rejected=relevant-year-closed'
    })
  })

  it('should name the relevant year in the log line when told nothing else', () => {
    const failure = issuingWindowClosedFailure(
      new RelevantYearWindowExpiredError(toYear(2026))
    )

    expect(failure.event?.reason).toBe(
      'relevantYear=2026 rejected=relevant-year-closed'
    )
  })
})

describe('issuingWindowClosedFailureFor', () => {
  it('should give the 409 for a refusal once the year has closed', () => {
    const failure = issuingWindowClosedFailureFor(
      new RelevantYearWindowExpiredError(toYear(2026)),
      'prnId=prn-1'
    )

    expect(failure?.event?.reason).toBe(
      'prnId=prn-1 rejected=relevant-year-closed'
    )
  })

  it('should give nothing for any other error', () => {
    expect(
      issuingWindowClosedFailureFor(new Error('elsewhere'))
    ).toBeUndefined()
  })
})
