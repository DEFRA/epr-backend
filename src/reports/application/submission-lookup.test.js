import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { partialMock } from '#test/type-helpers.js'
import { hasStoredSubmission, resubmittedAt } from './submission-lookup.js'

/**
 * @import { PeriodicReport, ReportPerPeriod, ReportSummary } from '#reports/repository/port.js'
 */

const YEAR = toYear(2026)

/**
 * @param {Pick<ReportPerPeriod, 'current' | 'previousSubmissions'>} slot
 * @returns {PeriodicReport}
 */
const withQuarterOne = (slot) =>
  partialMock({
    year: YEAR,
    reports: {
      quarterly: { 1: partialMock({ ...slot }) }
    }
  })

/** @type {ReportSummary} */
const submission = partialMock({ id: 'report-1', submissionNumber: 1 })

describe('hasStoredSubmission', () => {
  it.each([
    ['no periodic report', null, false],
    [
      'a slot left empty',
      withQuarterOne({ current: null, previousSubmissions: [] }),
      false
    ],
    [
      'a current submission',
      withQuarterOne({ current: submission, previousSubmissions: [] }),
      true
    ],
    [
      'only a previous submission',
      withQuarterOne({ current: null, previousSubmissions: [submission] }),
      true
    ]
  ])('given %s, returns %s', (_, periodicReport, expected) => {
    expect(hasStoredSubmission(periodicReport, 'quarterly', 1)).toBe(expected)
  })
})

describe('resubmittedAt', () => {
  /**
   * @param {number} submissionNumber
   * @param {import('#reports/domain/report-status.js').ReportStatus} status
   * @param {string | null} [submittedAt]
   * @returns {ReportSummary}
   */
  const report = (submissionNumber, status, submittedAt = null) =>
    partialMock({
      id: `report-${submissionNumber}`,
      submissionNumber,
      status,
      submittedAt
    })
  const FIRST = '2026-04-10T09:00:00.000Z'
  const SECOND = '2026-05-10T09:00:00.000Z'
  const THIRD = '2026-06-10T09:00:00.000Z'

  it.each([
    ['no periodic report', null, null],
    [
      'only submission 1',
      null,
      withQuarterOne({
        current: report(1, 'submitted', FIRST),
        previousSubmissions: []
      })
    ],
    [
      'submission 2 still in progress',
      null,
      withQuarterOne({
        current: report(2, 'in_progress'),
        previousSubmissions: [report(1, 'submitted', FIRST)]
      })
    ],
    [
      'submission 2 submitted',
      SECOND,
      withQuarterOne({
        current: report(2, 'submitted', SECOND),
        previousSubmissions: [report(1, 'submitted', FIRST)]
      })
    ],
    [
      'submissions 2 and 3 submitted',
      SECOND,
      withQuarterOne({
        current: report(3, 'submitted', THIRD),
        previousSubmissions: [
          report(2, 'submitted', SECOND),
          report(1, 'submitted', FIRST)
        ]
      })
    ]
  ])(
    'given %s, submission 1 was resubmitted at %s',
    (_, expected, periodicReport) => {
      expect(
        resubmittedAt(periodicReport, {
          cadence: 'quarterly',
          period: 1,
          submissionNumber: 1
        })
      ).toBe(expected)
    }
  )
})
