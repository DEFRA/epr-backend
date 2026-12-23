import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { partialMock } from '#test/type-helpers.js'
import { hasStoredSubmission, isResubmitted } from './submission-lookup.js'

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

describe('isResubmitted', () => {
  /**
   * @param {number} submissionNumber
   * @param {import('#reports/domain/report-status.js').ReportStatus} status
   * @returns {ReportSummary}
   */
  const report = (submissionNumber, status) =>
    partialMock({ id: `report-${submissionNumber}`, submissionNumber, status })

  it.each([
    ['no periodic report', false, null],
    [
      'only submission 1',
      false,
      withQuarterOne({
        current: report(1, 'submitted'),
        previousSubmissions: []
      })
    ],
    [
      'submission 2 still in progress',
      false,
      withQuarterOne({
        current: report(2, 'in_progress'),
        previousSubmissions: [report(1, 'submitted')]
      })
    ],
    [
      'submission 2 submitted',
      true,
      withQuarterOne({
        current: report(2, 'submitted'),
        previousSubmissions: [report(1, 'submitted')]
      })
    ],
    [
      'submission 2 submitted and submission 3 in progress',
      true,
      withQuarterOne({
        current: report(3, 'in_progress'),
        previousSubmissions: [report(2, 'submitted'), report(1, 'submitted')]
      })
    ]
  ])(
    'given %s, submission 1 counts as resubmitted: %s',
    (_, expected, periodicReport) => {
      expect(
        isResubmitted(periodicReport, {
          cadence: 'quarterly',
          period: 1,
          submissionNumber: 1
        })
      ).toBe(expected)
    }
  )
})
