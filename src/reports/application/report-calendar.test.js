import { utcCalendarDate } from '#common/helpers/date-formatter.js'
import { toYear, utcYearOf } from '#common/helpers/dates/year.js'
import { standingByYear } from '#organisation-read-model/index.js'
import { PERIOD_STATUS } from '#reports/domain/period-status.js'
import { REPORT_STATUS } from '#reports/domain/report-status.js'
import { config } from '#root/config.js'
import {
  requiredReportingPeriods,
  reportingPeriodsByKind,
  yearCalendar
} from './report-calendar.js'

/**
 * @import { AccreditationStatus, Registration, StatusTimeline } from '#organisation-read-model/index.js'
 * @import { PeriodicReport } from '#reports/repository/port.js'
 */

/**
 * @template {string} S
 * @param {S} status
 * @returns {(date: string) => StatusTimeline<S>[number]}
 */
const changeTo = (status) => (date) => ({ status, at: `${date}T00:00:00.000Z` })

const approvedOn = changeTo('approved')

/**
 * Approved, sent back to created, and approved again from its validFrom in
 * July, as the read model serves it: only the approval since the re-creation.
 */
const recreatedAccreditation = () => [approvedOn('2026-07-01')]
const suspendedOn = changeTo('suspended')
const cancelledOn = changeTo('cancelled')

const AFTER_YEAR_END = new Date('2027-01-02T12:00:00Z')

/**
 * @param {object} fields
 * @returns {Registration}
 */
const withStanding = (fields) => {
  const registration = /** @type {Registration} */ (
    /** @type {unknown} */ (fields)
  )

  return {
    ...registration,
    standingByDate: standingByYear(
      registration,
      utcYearOf(utcCalendarDate(AFTER_YEAR_END))
    )
  }
}

/**
 * @param {StatusTimeline<AccreditationStatus>} [accreditation]
 * @returns {Registration}
 */
const registeredSinceLastYear = (accreditation) =>
  withStanding({
    status: { timeline: [approvedOn('2025-06-02')] },
    accreditations: accreditation
      ? {
          2026: {
            accreditationNumber: 'ACC-2026',
            status: {
              current: accreditation.at(-1)?.status,
              timeline: accreditation
            }
          }
        }
      : {}
  })

/**
 * @param {boolean} enabled
 */
const withMidYearStatusTransition = (enabled) => {
  beforeEach(() => {
    config.set('featureFlags.midYearStatusTransition', enabled)
  })
  afterEach(() => {
    config.reset('featureFlags.midYearStatusTransition')
  })
}

/**
 * @param {{
 *   registration: Registration,
 *   storedReport?: PeriodicReport | null,
 *   allSubmissions?: boolean,
 *   now?: Date
 * }} params
 */
const calendar = ({
  registration,
  storedReport = null,
  allSubmissions,
  now = AFTER_YEAR_END
}) =>
  yearCalendar({
    registration,
    storedReport,
    year: toYear(2026),
    allSubmissions,
    now
  })

/**
 * @param {{ period: number, startDate: string, endDate: string }[] | undefined} periods
 */
const spans = (periods = []) =>
  periods.map(({ period, startDate, endDate }) => ({
    period,
    startDate,
    endDate
  }))

/**
 * @param {{ period: number }[] | undefined} periods
 */
const periodNumbers = (periods = []) => periods.map(({ period }) => period)

describe('yearCalendar', () => {
  withMidYearStatusTransition(true)

  it('has part-period reporting obligations for a quarter and a month when accredited mid-quarter', () => {
    const result = calendar({
      registration: registeredSinceLastYear([approvedOn('2026-02-15')])
    })

    expect(spans(result.registeredOnly?.reportingPeriods)).toEqual([
      { period: 1, startDate: '2026-01-01', endDate: '2026-02-14' }
    ])
    expect(result.accredited?.accreditationNumber).toBe('ACC-2026')
    expect(spans(result.accredited?.reportingPeriods.slice(0, 2))).toEqual([
      { period: 2, startDate: '2026-02-15', endDate: '2026-02-28' },
      { period: 3, startDate: '2026-03-01', endDate: '2026-03-31' }
    ])
    expect(result.accredited?.reportingPeriods).toHaveLength(11)
  })

  it('has one reporting obligation for a month in which the accreditation is cancelled and reinstated', () => {
    const result = calendar({
      registration: registeredSinceLastYear([
        approvedOn('2026-01-01'),
        suspendedOn('2026-09-01'),
        cancelledOn('2026-09-10'),
        approvedOn('2026-09-25')
      ])
    })

    expect(
      spans(result.accredited?.reportingPeriods).filter(
        ({ period }) => period === 9
      )
    ).toEqual([{ period: 9, startDate: '2026-09-01', endDate: '2026-09-30' }])
    expect(periodNumbers(result.accredited?.reportingPeriods)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
    ])
    expect(spans(result.registeredOnly?.reportingPeriods)).toEqual([
      { period: 3, startDate: '2026-09-10', endDate: '2026-09-24' }
    ])
  })

  it('has one reporting obligation for a quarter registered-only twice within it', () => {
    const result = calendar({
      registration: registeredSinceLastYear([
        approvedOn('2026-01-01'),
        suspendedOn('2026-06-15'),
        cancelledOn('2026-07-01'),
        approvedOn('2026-08-01'),
        suspendedOn('2026-08-15'),
        cancelledOn('2026-09-01')
      ])
    })

    expect(spans(result.registeredOnly?.reportingPeriods)).toEqual([
      { period: 3, startDate: '2026-07-01', endDate: '2026-09-30' },
      { period: 4, startDate: '2026-10-01', endDate: '2026-12-31' }
    ])
    expect(periodNumbers(result.accredited?.reportingPeriods)).toEqual([
      1, 2, 3, 4, 5, 6, 8
    ])
  })

  it('does not list a month until its last part has ended', () => {
    const result = calendar({
      registration: registeredSinceLastYear([
        approvedOn('2026-01-01'),
        suspendedOn('2026-09-01'),
        cancelledOn('2026-09-10'),
        approvedOn('2026-09-25')
      ]),
      now: new Date('2026-09-15T12:00:00Z')
    })

    expect(periodNumbers(result.accredited?.reportingPeriods)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8
    ])
    expect(result).not.toHaveProperty('registeredOnly')
  })

  it('lists only the periods that have ended while the year is running', () => {
    const result = calendar({
      registration: registeredSinceLastYear(),
      now: new Date('2026-07-15T12:00:00Z')
    })

    expect(periodNumbers(result.registeredOnly?.reportingPeriods)).toEqual([
      1, 2
    ])
    expect(result).not.toHaveProperty('accredited')
  })

  it('says whether a period is due or overdue as of the given date', () => {
    const result = calendar({
      registration: registeredSinceLastYear(),
      now: new Date('2026-07-15T12:00:00Z')
    })

    expect(
      result.registeredOnly?.reportingPeriods.map(
        ({ period, periodStatus }) => ({ period, periodStatus })
      )
    ).toEqual([
      { period: 1, periodStatus: PERIOD_STATUS.OVERDUE },
      { period: 2, periodStatus: PERIOD_STATUS.DUE }
    ])
  })

  describe('stored reports', () => {
    const submittedReport = {
      id: 'report-1',
      status: REPORT_STATUS.SUBMITTED,
      submissionNumber: 1,
      submittedAt: '2026-04-10T09:00:00.000Z',
      submittedBy: {
        id: 'user-1',
        name: 'Test User',
        email: 'test.user@example.com',
        position: 'Officer'
      },
      resubmissionRequired: null
    }

    /**
     * @param {number} year
     * @returns {PeriodicReport}
     */
    const storedQuarterOne = (year) =>
      /** @type {PeriodicReport} */ (
        /** @type {unknown} */ ({
          organisationNumber: '500001',
          registrationNumber: 'R25SR500010912PL',
          year,
          reports: {
            quarterly: {
              1: {
                startDate: `${year}-01-01`,
                endDate: `${year}-03-31`,
                dueDate: `${year}-04-20`,
                current: submittedReport
              }
            }
          }
        })
      )

    it("shows a stored report on its period, without its id or the submitter's", () => {
      const result = calendar({
        registration: registeredSinceLastYear(),
        storedReport: storedQuarterOne(2026)
      })

      expect(result.registeredOnly?.reportingPeriods[0].report).toEqual({
        status: REPORT_STATUS.SUBMITTED,
        submissionNumber: 1,
        submittedAt: '2026-04-10T09:00:00.000Z',
        submittedBy: { name: 'Test User', position: 'Officer' }
      })
    })

    it('does not list accredited reports for an accreditation the read model dropped', () => {
      const storedMarch = /** @type {PeriodicReport} */ (
        /** @type {unknown} */ ({
          organisationNumber: '500001',
          registrationNumber: 'R25SR500010912PL',
          year: 2026,
          reports: {
            monthly: {
              3: {
                startDate: '2026-03-01',
                endDate: '2026-03-31',
                dueDate: '2026-04-20',
                current: submittedReport
              }
            }
          }
        })
      )

      const result = calendar({
        registration: registeredSinceLastYear(),
        storedReport: storedMarch
      })

      expect(result).not.toHaveProperty('accredited')
    })

    describe('resubmitted period', () => {
      const resubmittedQuarterOne = /** @type {PeriodicReport} */ (
        /** @type {unknown} */ ({
          organisationNumber: '500001',
          registrationNumber: 'R25SR500010912PL',
          year: 2026,
          reports: {
            quarterly: {
              1: {
                startDate: '2026-01-01',
                endDate: '2026-03-31',
                dueDate: '2026-04-20',
                current: {
                  ...submittedReport,
                  id: 'report-2',
                  submissionNumber: 2
                },
                previousSubmissions: [submittedReport]
              }
            }
          }
        })
      )

      /**
       * @param {boolean} [allSubmissions]
       */
      const quarterOneSubmissions = (allSubmissions) =>
        calendar({
          registration: registeredSinceLastYear(),
          storedReport: resubmittedQuarterOne,
          allSubmissions
        })
          .registeredOnly?.reportingPeriods.filter(({ period }) => period === 1)
          .map(({ submissionNumber, periodStatus }) => ({
            submissionNumber,
            periodStatus
          }))

      it('shows only the current submission', () => {
        expect(quarterOneSubmissions()).toEqual([
          { submissionNumber: 2, periodStatus: PERIOD_STATUS.SUBMITTED }
        ])
      })

      it('shows every submission, oldest first, when all are asked for', () => {
        expect(quarterOneSubmissions(true)).toEqual([
          { submissionNumber: 1, periodStatus: PERIOD_STATUS.SUBMITTED },
          { submissionNumber: 2, periodStatus: PERIOD_STATUS.SUBMITTED }
        ])
      })
    })
  })
})

describe('yearCalendar with mid-year status transition off', () => {
  withMidYearStatusTransition(false)

  it('lists whole accredited months from the one the accreditation began in', () => {
    const result = calendar({
      registration: registeredSinceLastYear([approvedOn('2026-02-15')])
    })

    expect(result).not.toHaveProperty('registeredOnly')
    expect(spans(result.accredited?.reportingPeriods.slice(0, 2))).toEqual([
      { period: 2, startDate: '2026-02-01', endDate: '2026-02-28' },
      { period: 3, startDate: '2026-03-01', endDate: '2026-03-31' }
    ])
    expect(result.accredited?.reportingPeriods).toHaveLength(11)
  })

  it('lists whole registered-only quarters from the one the accreditation was cancelled in', () => {
    const result = calendar({
      registration: registeredSinceLastYear([
        approvedOn('2026-01-01'),
        cancelledOn('2026-07-10')
      ])
    })

    expect(result).not.toHaveProperty('accredited')
    expect(spans(result.registeredOnly?.reportingPeriods)).toEqual([
      { period: 3, startDate: '2026-07-01', endDate: '2026-09-30' },
      { period: 4, startDate: '2026-10-01', endDate: '2026-12-31' }
    ])
  })

  it('lists nothing for a cancelled registration, whatever its accreditation', () => {
    const registration = withStanding({
      status: {
        current: 'cancelled',
        timeline: [approvedOn('2025-06-02'), cancelledOn('2026-05-10')]
      },
      accreditations: {
        2026: {
          accreditationNumber: 'ACC-2026',
          status: { current: 'approved', timeline: [approvedOn('2026-01-01')] }
        }
      }
    })

    expect(calendar({ registration })).toEqual({ year: 2026 })
  })

  it('lists nothing for a cancelled registered-only registration', () => {
    const registration = withStanding({
      status: {
        current: 'cancelled',
        timeline: [approvedOn('2025-06-02'), cancelledOn('2026-05-10')]
      },
      accreditations: {}
    })

    expect(calendar({ registration })).toEqual({ year: 2026 })
  })

  it('lists whole accredited months again once a cancelled accreditation is reinstated', () => {
    const result = calendar({
      registration: registeredSinceLastYear([
        approvedOn('2026-01-01'),
        cancelledOn('2026-07-10'),
        approvedOn('2026-08-03')
      ])
    })

    expect(result).not.toHaveProperty('registeredOnly')
    expect(periodNumbers(result.accredited?.reportingPeriods)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
    ])
  })

  it('lists whole quarters from the one a registration was approved in', () => {
    const registration = withStanding({
      status: { timeline: [approvedOn('2026-05-15')] },
      accreditations: {}
    })

    expect(
      spans(calendar({ registration }).registeredOnly?.reportingPeriods)
    ).toEqual([
      { period: 2, startDate: '2026-04-01', endDate: '2026-06-30' },
      { period: 3, startDate: '2026-07-01', endDate: '2026-09-30' },
      { period: 4, startDate: '2026-10-01', endDate: '2026-12-31' }
    ])
  })
})

describe('reportingPeriodsByKind', () => {
  const storedMarch = /** @type {PeriodicReport} */ (
    /** @type {unknown} */ ({
      organisationNumber: '500001',
      registrationNumber: 'R25SR500010912PL',
      year: 2026,
      reports: {
        monthly: {
          3: {
            startDate: '2026-03-01',
            endDate: '2026-03-31',
            dueDate: '2026-04-20',
            current: { id: 'report-1', submissionNumber: 1 }
          }
        }
      }
    })
  )

  const storedFirstQuarter = /** @type {PeriodicReport} */ (
    /** @type {unknown} */ ({
      organisationNumber: '500001',
      registrationNumber: 'R25SR500010912PL',
      year: 2026,
      reports: {
        quarterly: {
          1: {
            startDate: '2026-01-01',
            endDate: '2026-03-31',
            dueDate: '2026-04-20',
            current: { id: 'report-2', submissionNumber: 1 }
          }
        }
      }
    })
  )

  /**
   * @param {Registration} registration
   * @param {PeriodicReport | null} [storedReport]
   */
  const byKind = (registration, storedReport = null) =>
    reportingPeriodsByKind({
      registration,
      storedReport,
      year: toYear(2026),
      now: AFTER_YEAR_END
    })

  describe('with mid-year status transition on', () => {
    withMidYearStatusTransition(true)

    it('lists both kinds, split at the accreditation date', () => {
      const result = byKind(registeredSinceLastYear([approvedOn('2026-02-15')]))

      expect(spans(result.registeredOnly.periods)).toEqual([
        { period: 1, startDate: '2026-01-01', endDate: '2026-02-14' }
      ])
      expect(spans(result.accredited.periods.slice(0, 1))).toEqual([
        { period: 2, startDate: '2026-02-15', endDate: '2026-02-28' }
      ])
      expect(result.accreditationNumber).toBe('ACC-2026')
    })
  })

  describe('with mid-year status transition off', () => {
    withMidYearStatusTransition(false)

    it('lists only the stored reports of an accreditation cancelled since', () => {
      const result = byKind(
        registeredSinceLastYear([
          approvedOn('2026-02-15'),
          cancelledOn('2026-07-10')
        ]),
        storedMarch
      )

      expect(periodNumbers(result.accredited.periods)).toEqual([3])
      expect(periodNumbers(result.registeredOnly.periods)).toEqual([1, 3, 4])
    })

    it('lists only the current kind, in whole periods', () => {
      const result = byKind(registeredSinceLastYear([approvedOn('2026-02-15')]))

      expect(result.registeredOnly.periods).toEqual([])
      expect(spans(result.accredited.periods.slice(0, 1))).toEqual([
        { period: 2, startDate: '2026-02-01', endDate: '2026-02-28' }
      ])
    })
  })

  it('gives registered-only a quarterly cadence and accredited a monthly one', () => {
    const result = byKind(registeredSinceLastYear([approvedOn('2026-02-15')]))

    expect(result.registeredOnly.cadence).toBe('quarterly')
    expect(result.accredited.cadence).toBe('monthly')
  })

  it('leaves out a stored accredited report with no accreditation for the year', () => {
    const result = byKind(registeredSinceLastYear(), storedMarch)

    expect(result.accredited.periods).toEqual([])
    expect(result.accreditationNumber).toBeUndefined()
  })

  describe.each([true, false])(
    'with mid-year status transition %s',
    (midYearStatusTransition) => {
      withMidYearStatusTransition(midYearStatusTransition)

      it('leaves out a stored report for a month before the accreditation began', () => {
        const result = byKind(
          registeredSinceLastYear([approvedOn('2026-04-10')]),
          storedMarch
        )

        expect(
          result.accredited.periods.map(({ period }) => period)
        ).not.toContain(3)
        expect(result.accredited.periods[0].period).toBe(4)
      })

      it('leaves out a stored report for a month approved before a re-creation', () => {
        const result = byKind(
          registeredSinceLastYear(recreatedAccreditation()),
          storedMarch
        )

        expect(
          result.accredited.periods.map(({ period }) => period)
        ).not.toContain(3)
        expect(result.accredited.periods[0].period).toBe(7)
      })

      it('lists a stored report of an accreditation cancelled since', () => {
        const result = byKind(
          registeredSinceLastYear([
            approvedOn('2026-02-15'),
            cancelledOn('2026-07-10')
          ]),
          storedMarch
        )

        expect(result.accredited.periods.map(({ period }) => period)).toContain(
          3
        )
      })

      it('lists a stored registered-only report from before the accreditation', () => {
        const result = byKind(
          registeredSinceLastYear([approvedOn('2026-01-01')]),
          storedFirstQuarter
        )

        expect(
          result.registeredOnly.periods.map(({ period }) => period)
        ).toEqual([1])
      })
    }
  )
})

describe('requiredReportingPeriods', () => {
  /**
   * @param {Parameters<typeof requiredReportingPeriods>[0] & { period: number }} params
   */
  const owes = ({ period, ...params }) =>
    requiredReportingPeriods(params).some(
      (required) => required.period === period
    )

  /**
   * @param {Registration} registration
   * @param {{ year?: number, cadence: 'quarterly' | 'monthly', period: number }} params
   */
  const required = (registration, { year = 2026, cadence, period }) =>
    owes({
      registration,
      year: toYear(year),
      cadence,
      period,
      now: AFTER_YEAR_END
    })

  describe.each([true, false])(
    'with mid-year status transition %s',
    (enabled) => {
      withMidYearStatusTransition(enabled)

      it('lists the ended registered-only quarters of the year', () => {
        expect(
          requiredReportingPeriods({
            registration: registeredSinceLastYear(),
            year: toYear(2026),
            cadence: 'quarterly',
            now: AFTER_YEAR_END
          }).map(({ period }) => period)
        ).toEqual([1, 2, 3, 4])
      })

      it('owes a registered-only quarter the registration was approved in', () => {
        expect(
          required(registeredSinceLastYear(), {
            cadence: 'quarterly',
            period: 1
          })
        ).toBe(true)
      })

      it('owes no registered-only quarter of a year before the registration was approved', () => {
        expect(
          required(registeredSinceLastYear(), {
            year: 2024,
            cadence: 'quarterly',
            period: 4
          })
        ).toBe(false)
      })

      it('owes no registered-only quarter that ended before the registration was approved', () => {
        expect(
          required(registeredSinceLastYear(), {
            year: 2025,
            cadence: 'quarterly',
            period: 1
          })
        ).toBe(false)
      })

      it('owes the registered-only quarter the registration was approved part way through', () => {
        expect(
          required(registeredSinceLastYear(), {
            year: 2025,
            cadence: 'quarterly',
            period: 2
          })
        ).toBe(true)
      })

      it('owes no period that has not ended', () => {
        expect(
          owes({
            registration: registeredSinceLastYear(),
            year: toYear(2026),
            cadence: 'quarterly',
            period: 4,
            now: new Date('2026-11-01T00:00:00Z')
          })
        ).toBe(false)
      })

      describe('for a registration accredited in July', () => {
        const accreditedInJuly = () =>
          registeredSinceLastYear([approvedOn('2026-07-01')])

        it('owes the registered-only quarters before the accreditation', () => {
          expect(
            required(accreditedInJuly(), { cadence: 'quarterly', period: 2 })
          ).toBe(true)
        })

        it('owes no registered-only quarter after the accreditation', () => {
          expect(
            required(accreditedInJuly(), { cadence: 'quarterly', period: 4 })
          ).toBe(false)
        })

        it('owes accredited months from the accreditation', () => {
          expect(
            required(accreditedInJuly(), { cadence: 'monthly', period: 7 })
          ).toBe(true)
        })

        it('owes no accredited month before the accreditation', () => {
          expect(
            required(accreditedInJuly(), { cadence: 'monthly', period: 6 })
          ).toBe(false)
        })
      })

      describe('for an accreditation re-created before its validFrom in July', () => {
        const recreated = () =>
          registeredSinceLastYear(recreatedAccreditation())

        it('owes no accredited month approved before the re-creation', () => {
          expect(required(recreated(), { cadence: 'monthly', period: 2 })).toBe(
            false
          )
        })

        it('owes accredited months from its validFrom', () => {
          expect(required(recreated(), { cadence: 'monthly', period: 7 })).toBe(
            true
          )
        })
      })
    }
  )

  describe.each([
    { enabled: true, owed: true },
    { enabled: false, owed: false }
  ])(
    'for the registered-only part of a quarter accredited part way through, with mid-year status transition $enabled',
    ({ enabled, owed }) => {
      withMidYearStatusTransition(enabled)

      it(`is ${owed ? '' : 'not '}owed once that part ends, before the quarter does`, () => {
        expect(
          owes({
            registration: registeredSinceLastYear([approvedOn('2026-07-11')]),
            year: toYear(2026),
            cadence: 'quarterly',
            period: 3,
            now: new Date('2026-07-20T00:00:00Z')
          })
        ).toBe(owed)
      })
    }
  )
})
