import { findPeriodSlot } from '#reports/domain/find-period-slot.js'
import { REPORT_STATUS } from '#reports/domain/report-status.js'

/**
 * @import { Cadence } from '#reports/domain/cadence.js'
 * @import { PeriodRef } from '#reports/domain/period-key.js'
 * @import { PeriodicReport, ReportSummary } from '#reports/repository/port.js'
 */

/**
 * Finds the submission summary for a specific submission number within a
 * periodic report, checking both the current slot and previous submissions.
 * @param {PeriodicReport | null} periodicReport
 * @param {Cadence} cadence
 * @param {number} period
 * @param {number} submissionNumber
 * @returns {import('#reports/repository/port.js').ReportSummary | null}
 */
export function findSubmissionByNumber(
  periodicReport,
  cadence,
  period,
  submissionNumber
) {
  const slot = findPeriodSlot(periodicReport, { cadence, period })
  if (!slot) {
    return null
  }
  if (slot.current?.submissionNumber === submissionNumber) {
    return slot.current
  }
  return (
    slot.previousSubmissions?.find(
      (s) => s.submissionNumber === submissionNumber
    ) ?? null
  )
}

/**
 * Finds the report ID for a specific submission number within a periodic
 * report, checking both the current slot and previous submissions.
 * @param {PeriodicReport | null} periodicReport
 * @param {Cadence} cadence
 * @param {number} period
 * @param {number} submissionNumber
 * @returns {string|null}
 */
export function findReportIdBySubmissionNumber(
  periodicReport,
  cadence,
  period,
  submissionNumber
) {
  return (
    findSubmissionByNumber(periodicReport, cadence, period, submissionNumber)
      ?.id ?? null
  )
}

/**
 * Whether any submission is stored for the period.
 * @param {PeriodicReport | null} periodicReport
 * @param {Cadence} cadence
 * @param {number} period
 * @returns {boolean}
 */
export function hasStoredSubmission(periodicReport, cadence, period) {
  const slot = findPeriodSlot(periodicReport, { cadence, period })
  return Boolean(slot?.current) || (slot?.previousSubmissions?.length ?? 0) > 0
}

/**
 * When the period's next submission after this one was submitted, or null
 * while none has been.
 * @param {PeriodicReport | null} periodicReport
 * @param {Pick<PeriodRef, 'cadence' | 'period'> & { submissionNumber: number }} submission
 * @returns {string | null}
 */
export function resubmittedAt(
  periodicReport,
  { cadence, period, submissionNumber }
) {
  const slot = findPeriodSlot(periodicReport, { cadence, period })
  const [resubmission] = [slot?.current, ...(slot?.previousSubmissions ?? [])]
    .filter(isSubmitted)
    .filter((later) => later.submissionNumber > submissionNumber)
    .sort((a, b) => a.submissionNumber - b.submissionNumber)
  return resubmission ? resubmission.submittedAt : null
}

/**
 * @param {ReportSummary | null | undefined} report
 * @returns {report is ReportSummary}
 */
const isSubmitted = (report) => report?.status === REPORT_STATUS.SUBMITTED
