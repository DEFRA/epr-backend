import { toYear } from '#common/helpers/dates/year.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import { describe, it, expect } from 'vitest'

import {
  WASTE_PROCESSING_TYPE,
  REPROCESSING_TYPE
} from '#domain/organisations/model.js'
import {
  assertDecemberWasteDeclarable,
  decemberWasteDeclarationWindow
} from './december-waste-window.js'

const DEFAULT_DECEMBER_WASTE_WINDOW = { windowStart: '12-01' }

const outputReprocessor = {
  accreditationNumber: toAccreditationNumber('A26ER0000000001PA'),
  accreditationYear: toYear(2026),
  wasteProcessingType: WASTE_PROCESSING_TYPE.REPROCESSOR,
  reprocessingType: REPROCESSING_TYPE.OUTPUT
}

const inputReprocessor = {
  accreditationNumber: toAccreditationNumber('A26ER0000000002PA'),
  accreditationYear: toYear(2026),
  wasteProcessingType: WASTE_PROCESSING_TYPE.REPROCESSOR,
  reprocessingType: REPROCESSING_TYPE.INPUT
}

const exporter = {
  accreditationNumber: toAccreditationNumber('A26EX0000000003PA'),
  accreditationYear: toYear(2026),
  wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER
}

describe('assertDecemberWasteDeclarable', () => {
  const inWindow = new Date('2026-12-15T12:00:00.000Z')
  const outsideWindow = new Date('2026-06-15T12:00:00.000Z')

  const throwsNotDeclarable = expect.objectContaining({
    output: expect.objectContaining({ statusCode: 409 }),
    data: {
      errors: [
        {
          status: '409',
          code: 'december-waste-declarations-closed',
          title: 'December waste can only be declared within its window',
          meta: {
            reason: 'notStarted',
            period: {
              from: '2026-12-01',
              to: '2027-01-31',
              closesAt: '2027-01-31T23:30:00.000Z'
            }
          }
        }
      ]
    }
  })

  it('does not throw when isDecemberWaste is false, regardless of type or window', () => {
    expect(() =>
      assertDecemberWasteDeclarable({
        accreditation: exporter,
        isDecemberWaste: false,
        now: outsideWindow,
        decemberWaste: DEFAULT_DECEMBER_WASTE_WINDOW
      })
    ).not.toThrow()
  })

  // The window gates every declarer alike (PAE-1922): the December disclosure
  // duty is uniform across accreditation types, so who accrues a December
  // balance governs pool routing, not whether the declaration is permitted.
  it.each([
    ['an output reprocessor', outputReprocessor],
    ['an input reprocessor', inputReprocessor],
    ['an exporter', exporter]
  ])('does not throw for %s inside the window', (_label, accreditation) => {
    expect(() =>
      assertDecemberWasteDeclarable({
        accreditation,
        isDecemberWaste: true,
        now: inWindow,
        decemberWaste: DEFAULT_DECEMBER_WASTE_WINDOW
      })
    ).not.toThrow()
  })

  it.each([
    ['an output reprocessor', outputReprocessor],
    ['an input reprocessor', inputReprocessor],
    ['an exporter', exporter]
  ])('throws for %s outside the window', (_label, accreditation) => {
    expect(() =>
      assertDecemberWasteDeclarable({
        accreditation,
        isDecemberWaste: true,
        now: outsideWindow,
        decemberWaste: DEFAULT_DECEMBER_WASTE_WINDOW
      })
    ).toThrow(throwsNotDeclarable)
  })
})

describe('assertDecemberWasteDeclarable once the deadline has passed', () => {
  const refusalOf = () => {
    try {
      assertDecemberWasteDeclarable({
        accreditation: outputReprocessor,
        isDecemberWaste: true,
        now: new Date('2027-01-31T23:30:00.000Z'),
        decemberWaste: DEFAULT_DECEMBER_WASTE_WINDOW
      })
    } catch (error) {
      return error
    }
    return undefined
  }

  it('should refuse with reason deadlinePassed', () => {
    expect(refusalOf()?.data.errors[0].meta).toEqual({
      reason: 'deadlinePassed',
      period: {
        from: '2026-12-01',
        to: '2027-01-31',
        closesAt: '2027-01-31T23:30:00.000Z'
      }
    })
  })

  it('should carry the code and the accreditation for the log line', () => {
    const refusal = refusalOf()

    expect(refusal?.code).toBe('december-waste-declarations-closed')
    expect(refusal?.event).toEqual({
      action: 'request_failure',
      reason:
        'accreditationNumber=A26ER0000000001PA rejected=december-waste-declarations-closed'
    })
  })
})

describe('decemberWasteDeclarationWindow', () => {
  it.each([
    {
      description: 'closed, not started, in mid-year',
      requestedAt: '2026-06-15T12:00:00.000Z',
      window: { status: 'closed', reason: 'notStarted' }
    },
    {
      description: 'closed, not started, the minute before the window starts',
      requestedAt: '2026-11-30T23:59:00.000Z',
      window: { status: 'closed', reason: 'notStarted' }
    },
    {
      description: 'open from the window start',
      requestedAt: '2026-12-01T00:00:00.000Z',
      window: { status: 'open' }
    },
    {
      description: 'open in mid-December',
      requestedAt: '2026-12-15T12:00:00.000Z',
      window: { status: 'open' }
    },
    {
      description: 'open on 1 January',
      requestedAt: '2027-01-01T00:00:00.000Z',
      window: { status: 'open' }
    },
    {
      description: 'open until 23:30 on 31 January',
      requestedAt: '2027-01-31T23:29:59.999Z',
      window: { status: 'open' }
    },
    {
      description: 'closed, deadline passed, from 23:30 on 31 January',
      requestedAt: '2027-01-31T23:30:00.000Z',
      window: { status: 'closed', reason: 'deadlinePassed' }
    }
  ])('should be $description', ({ requestedAt, window }) => {
    expect(
      decemberWasteDeclarationWindow(
        toYear(2026),
        new Date(requestedAt),
        DEFAULT_DECEMBER_WASTE_WINDOW
      )
    ).toEqual({
      ...window,
      period: {
        from: '2026-12-01',
        to: '2027-01-31',
        closesAt: '2027-01-31T23:30:00.000Z'
      }
    })
  })

  it.each([
    {
      description:
        'closed, not started, the minute before a summer-time start in UK time',
      requestedAt: '2026-05-31T22:59:00.000Z',
      window: { status: 'closed', reason: 'notStarted' }
    },
    {
      description: 'open from a summer-time start at midnight UK time',
      requestedAt: '2026-05-31T23:00:00.000Z',
      window: { status: 'open' }
    },
    {
      description: 'open on 31 January when the start is widened',
      requestedAt: '2027-01-31T23:29:00.000Z',
      window: { status: 'open' }
    },
    {
      description:
        'closed, deadline passed, from 23:30 on 31 January when the start is widened',
      requestedAt: '2027-01-31T23:30:00.000Z',
      window: { status: 'closed', reason: 'deadlinePassed' }
    }
  ])('should be $description', ({ requestedAt, window }) => {
    expect(
      decemberWasteDeclarationWindow(toYear(2026), new Date(requestedAt), {
        windowStart: '06-01'
      })
    ).toEqual({
      ...window,
      period: {
        from: '2026-06-01',
        to: '2027-01-31',
        closesAt: '2027-01-31T23:30:00.000Z'
      }
    })
  })

  it('should start on the configured day, at midnight UK time', () => {
    expect(
      decemberWasteDeclarationWindow(
        toYear(2026),
        new Date('2026-08-31T23:00:00.000Z'),
        { windowStart: '09-01' }
      )
    ).toEqual({
      status: 'open',
      period: {
        from: '2026-09-01',
        to: '2027-01-31',
        closesAt: '2027-01-31T23:30:00.000Z'
      }
    })
  })
})
