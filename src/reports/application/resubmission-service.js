import Boom from '@hapi/boom'
import { conflict } from '#common/helpers/logging/cdp-boom.js'
import {
  RESUBMISSION_INELIGIBLE_REASON,
  isResubmissionRequired,
  resubmissionIneligibleReasonToErrorCode
} from '#reports/domain/resubmission.js'
import { REPORT_STATUS } from '#reports/domain/report-status.js'
import { findPeriodSlot } from '#reports/domain/find-period-slot.js'
import { errorCodes } from '#reports/enums/error-codes.js'
import { findSubmissionByNumber } from './submission-lookup.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { Cadence } from '#reports/domain/cadence.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { PeriodicReport, RegistrationKey } from '#reports/repository/port.js'
 */

/**
 * Determines whether a submission is the latest submission for its period, by
 * submission number, regardless of status. Only the latest submission may be
 * unsubmitted: unsubmitting an earlier one would silently drop it from the admin
 * submission history (PAE-1657). This intentionally guards the absolute latest
 * submission, not merely the latest *submitted* one, so an earlier submitted
 * report cannot be unsubmitted while a later resubmission draft is in progress.
 * The caller separately requires the target to be submitted.
 * @param {import('#reports/repository/port.js').ReportsRepository} reportsRepository
 * @param {RegistrationKey} key
 * @param {Year} year
 * @param {Cadence} cadence
 * @param {number} period
 * @param {number} submissionNumber
 * @returns {Promise<boolean>}
 */
export async function isLatestSubmission(
  reportsRepository,
  { organisationNumber, registrationNumber },
  year,
  cadence,
  period,
  submissionNumber
) {
  const periodicReport = await reportsRepository.findPeriodicReport({
    organisationNumber,
    registrationNumber,
    year
  })
  return isLatestSubmissionOf(periodicReport, cadence, period, submissionNumber)
}

/**
 * Whether `submissionNumber` is the highest submission number recorded for
 * its period, regardless of status — the same "absolute latest, not merely
 * latest submitted" rule {@link isLatestSubmission} enforces, extracted here
 * so it can run against a periodic report already fetched once by the
 * caller instead of each check re-fetching it.
 * @param {PeriodicReport | null} periodicReport
 * @param {Cadence} cadence
 * @param {number} period
 * @param {number} submissionNumber
 * @returns {boolean}
 */
export function isLatestSubmissionOf(
  periodicReport,
  cadence,
  period,
  submissionNumber
) {
  const submissions = submissionNumbersFor(periodicReport, cadence, period)
  if (submissions.length === 0) {
    return false
  }
  return Math.max(...submissions) === submissionNumber
}

/**
 * The submission numbers the periodic report records for a period.
 * @param {PeriodicReport | null} periodicReport
 * @param {Cadence} cadence
 * @param {number} period
 * @returns {number[]}
 */
const submissionNumbersFor = (periodicReport, cadence, period) => {
  const slot = findPeriodSlot(periodicReport, { cadence, period })
  return [slot?.current, ...(slot?.previousSubmissions ?? [])].flatMap((s) =>
    s ? [s.submissionNumber] : []
  )
}

/**
 * Whether no submission the periodic report records for the period has a
 * higher number than `submissionNumber`. For a submission known to exist this
 * is the same as being the latest, and it still holds where the periodic
 * report, read from a secondary, does not record that submission yet.
 * @param {PeriodicReport | null} periodicReport
 * @param {Cadence} cadence
 * @param {number} period
 * @param {number} submissionNumber
 * @returns {boolean}
 */
const isUnsupersededIn = (periodicReport, cadence, period, submissionNumber) =>
  submissionNumbersFor(periodicReport, cadence, period).every(
    (recorded) => recorded <= submissionNumber
  )

/**
 * Whether an operator may request resubmission on a submitted report. The
 * target is a report known to exist, such as one read or just written.
 * @param {PeriodicReport | null} periodicReport
 * @param {object} target
 * @param {import('#reports/domain/report-status.js').ReportStatus} target.status
 * @param {import('#reports/repository/port.js').ReportResubmissionRequired|null} [target.resubmissionRequired]
 * @param {Cadence} target.cadence
 * @param {number} target.period
 * @param {number} target.submissionNumber
 * @returns {import('#reports/repository/port.js').ResubmissionIneligibleReason}
 */
export function resubmissionEligibility(periodicReport, target) {
  if (target.status !== REPORT_STATUS.SUBMITTED) {
    return RESUBMISSION_INELIGIBLE_REASON.NOT_SUBMITTED
  }
  if (isResubmissionRequired(target.resubmissionRequired)) {
    return RESUBMISSION_INELIGIBLE_REASON.ALREADY_REQUESTED
  }
  const { cadence, period, submissionNumber } = target
  if (!isUnsupersededIn(periodicReport, cadence, period, submissionNumber)) {
    return RESUBMISSION_INELIGIBLE_REASON.NOT_LATEST_SUBMISSION
  }
  return RESUBMISSION_INELIGIBLE_REASON.ELIGIBLE
}

/**
 * Whether an operator may request resubmission on the given submitted
 * report right now. Thin boolean wrapper over {@link resubmissionEligibility}.
 * @param {PeriodicReport | null} periodicReport
 * @param {object} target
 * @param {import('#reports/domain/report-status.js').ReportStatus} target.status
 * @param {import('#reports/repository/port.js').ReportResubmissionRequired|null} [target.resubmissionRequired]
 * @param {Cadence} target.cadence
 * @param {number} target.period
 * @param {number} target.submissionNumber
 * @returns {boolean}
 */
export function canRequestResubmission(periodicReport, target) {
  return (
    resubmissionEligibility(periodicReport, target) ===
    RESUBMISSION_INELIGIBLE_REASON.ELIGIBLE
  )
}

/**
 * Requests resubmission on an operator's own submitted report. Rejects
 * using {@link resubmissionEligibility}, then writes — the write can still
 * lose a race after the check passed, in which case it's rejected too.
 *
 * @param {object} params
 * @param {import('#reports/repository/port.js').ReportsRepository} params.reportsRepository
 * @param {OrganisationNumber} params.organisationNumber
 * @param {RegistrationNumber} params.registrationNumber
 * @param {Year} params.year
 * @param {Cadence} params.cadence
 * @param {number} params.period
 * @param {number} params.submissionNumber
 * @param {import('#reports/repository/port.js').UserSummary} params.requestedBy
 * @returns {Promise<import('#reports/repository/port.js').ReportRequiringResubmission>}
 */
export async function requestOperatorResubmission({
  reportsRepository,
  organisationNumber,
  registrationNumber,
  year,
  cadence,
  period,
  submissionNumber,
  requestedBy
}) {
  const reject = (reason) =>
    conflict(
      `Resubmission request not permitted for ${cadence} period ${period} of ${year} submission ${submissionNumber}`,
      reason,
      {
        event: {
          action: 'request_resubmission',
          reason: `cadence=${cadence} period=${period} year=${year} submissionNumber=${submissionNumber} rejected=${reason}`
        },
        payload: { reason }
      }
    )

  const periodicReport = await reportsRepository.findPeriodicReport({
    organisationNumber,
    registrationNumber,
    year
  })

  const target = findSubmissionByNumber(
    periodicReport,
    cadence,
    period,
    submissionNumber
  )

  if (!target) {
    throw Boom.notFound(
      `No report found for ${cadence} period ${period} of ${year} submission ${submissionNumber}`
    )
  }

  const eligibility = resubmissionEligibility(periodicReport, {
    status: target.status,
    resubmissionRequired: target.resubmissionRequired,
    cadence,
    period,
    submissionNumber
  })

  if (eligibility !== RESUBMISSION_INELIGIBLE_REASON.ELIGIBLE) {
    throw reject(resubmissionIneligibleReasonToErrorCode(eligibility))
  }

  const result =
    await reportsRepository.markSubmittedReportRequiringResubmissionByOperator({
      organisationNumber,
      registrationNumber,
      year,
      cadence,
      period,
      submissionNumber,
      requestedBy,
      requestedAt: new Date().toISOString()
    })

  if (!result) {
    throw reject(errorCodes.resubmissionRequestPreconditionFailed)
  }

  return result
}
