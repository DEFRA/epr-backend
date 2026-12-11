/** @import {SummaryLogFileId} from '#domain/summary-logs/ids.js' */
/** @import {KeyedSubmittedSummaryLog, SummaryLogsRepository} from '#summary-logs/repository/port.js' */
import { getIssuedTonnage } from '#packaging-recycling-notes/index.js'
import {
  wasteRecordStatesForHead,
  wasteRecordStatesInPeriodForHead
} from '#waste-records/index.js'
import {
  aggregateReportDetail,
  undatedReceivedRows
} from '#reports/domain/aggregation/aggregate-report-detail.js'
import { reportingDateFieldsFor } from '#reports/domain/aggregation/fields-by-operator-category.js'
import { reportOperatorCategory } from '#reports/domain/operator-category.js'
import { orsDetailsOf } from '#reports/domain/ors-details.js'
import { periodBounds } from '#reports/domain/reporting-period.js'
import { ledgerIdAtPath } from '#waste-balances/repository/ledger-schema.js'
import { assertPeriodRequired } from './assert-period-required.js'
import {
  assertNoExistingReport,
  assertResubmissionAllowed,
  getValidatedPeriodInfo
} from './create-report-validation.js'
import { canRequestResubmission } from './resubmission-service.js'
import { findReportIdBySubmissionNumber } from './submission-lookup.js'
import {
  assertReportDataComplete,
  summariseIncompleteData
} from './report-mandatory/assert-report-data-complete.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { Material } from '#domain/organisations/model.js'
 * @import { UkAddress } from '#organisation-read-model/index.js'
 * @import { PackagingRecyclingNotesRepository } from '#packaging-recycling-notes/index.js'
 * @import { AggregatedReportDetail } from '#reports/domain/aggregation/aggregate-report-detail.js'
 * @import { Cadence, CadenceAccreditation } from '#reports/domain/cadence.js'
 * @import { GeneratedPeriod } from '#reports/domain/generate-reporting-periods.js'
 * @import { ReportRegistration } from '#reports/domain/operator-category.js'
 * @import { HasReportSubmittedSinceParams, PeriodicReport, RegistrationKey } from '#reports/repository/port.js'
 * @import { PeriodFilter } from '#waste-records/index.js'
 */

/**
 * Application-layer facade over the reports repository for cross-module reads.
 * Consumers outside the reports module (for example summary-logs) depend on this
 * service rather than the repository port directly. See PAE-1686.
 *
 * @typedef {object} ReportsService
 * @property {(params: HasReportSubmittedSinceParams) => Promise<boolean>} hasReportSubmittedSince
 * @property {(params: import('#reports/repository/port.js').FindPeriodicReportParams) => Promise<PeriodicReport | null>} findPeriodicReport
 * @property {(reportId: string) => Promise<import('#reports/repository/port.js').Report>} findReportById
 */

/**
 * @param {import('#reports/repository/port.js').ReportsRepository} reportsRepository
 * @returns {ReportsService}
 */
export const createReportsService = (reportsRepository) => ({
  hasReportSubmittedSince: (params) =>
    reportsRepository.hasReportSubmittedSince(params),

  findPeriodicReport: (params) => reportsRepository.findPeriodicReport(params),

  findReportById: (reportId) => reportsRepository.findReportById(reportId)
})

/**
 * Looks up a stored report for a specific period and submission number.
 * @param {import('#reports/repository/port.js').ReportsRepository} reportsRepository
 * @param {RegistrationKey} key
 * @param {Year} year
 * @param {Cadence} cadence
 * @param {number} period
 * @param {number} submissionNumber
 * @returns {Promise<import('#reports/repository/port.js').Report | null>}
 */
export async function fetchReportBySubmissionNumber(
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

  const currentReportId = findReportIdBySubmissionNumber(
    periodicReport,
    cadence,
    period,
    submissionNumber
  )

  if (!currentReportId) {
    return null
  }

  return reportsRepository.findReportById(currentReportId)
}

/**
 * Formats a site address object into a single-line string.
 * @param {UkAddress} address
 * @returns {string}
 */
function formatSiteAddress(address) {
  if (!('line1' in address)) {
    return address.fullAddress
  }
  return (
    address.fullAddress ??
    [address.line1, address.line2, address.town, address.postcode]
      .filter(Boolean)
      .join(', ')
  )
}

/**
 * @typedef {Pick<AggregatedReportDetail, 'source' | 'recyclingActivity' | 'exportActivity' | 'wasteSent'> & {
 *   material: Material,
 *   wasteProcessingType: string,
 *   siteAddress: string | undefined,
 *   prn: { issuedTonnage: number } | null | undefined
 * }} ReportData
 */

/**
 * Extracts the report-specific fields from aggregated data and registration.
 * @param {AggregatedReportDetail & { prn?: { issuedTonnage: number } | null }} aggregated
 * @param {ReportRegistration['registration']} registration
 * @returns {ReportData}
 */
function buildReportData(aggregated, registration) {
  const { recyclingActivity, exportActivity, wasteSent, prn, source } =
    aggregated
  return {
    material: registration.material,
    wasteProcessingType: registration.wasteProcessingType,
    siteAddress:
      'site' in registration
        ? formatSiteAddress(registration.site.address)
        : undefined,
    source,
    recyclingActivity,
    prn,
    ...(exportActivity && { exportActivity }),
    wasteSent
  }
}

/**
 * Wraps a stored report with its `canRequestResubmission` flag for the
 * fetch-or-generate result. The completeness signal is a preview-only concern,
 * so the stored branch never carries it.
 *
 * @param {import('#reports/repository/port.js').Report} storedReport
 * @param {PeriodicReport | null} periodicReport
 * @returns {import('#reports/repository/port.js').Report & { canRequestResubmission: boolean }}
 */
function buildStoredReportResult(storedReport, periodicReport) {
  return {
    ...storedReport,
    canRequestResubmission: canRequestResubmission(periodicReport, {
      status: storedReport.status.currentStatus,
      resubmissionRequired: storedReport.resubmissionRequired,
      cadence: /** @type {Cadence} */ (storedReport.cadence),
      period: storedReport.period,
      submissionNumber: storedReport.submissionNumber
    })
  }
}

/**
 * Wraps the report a command wrote with its `canRequestResubmission` flag, so
 * the command can answer with the report as written rather than reading it
 * back. The flag takes the report's status from the write, and from the
 * periodic report only whether a later submission exists for its period, so a
 * periodic report that has not caught up with the report's own creation still
 * leaves it eligible.
 *
 * @param {import('#reports/repository/port.js').ReportsRepository} reportsRepository
 * @param {import('#reports/repository/port.js').Report} writtenReport
 * @returns {Promise<import('#reports/repository/port.js').Report & { canRequestResubmission: boolean }>}
 */
export async function withResubmissionEligibility(
  reportsRepository,
  writtenReport
) {
  const periodicReport = await reportsRepository.findPeriodicReport({
    organisationNumber: writtenReport.organisationNumber,
    registrationNumber: writtenReport.registrationNumber,
    year: writtenReport.year
  })
  return buildStoredReportResult(writtenReport, periodicReport)
}

/**
 * Finds the report for a given period with PRN tonnage. Returns the stored
 * report if one exists, otherwise computes one from waste records.
 *
 * @param {object} params
 * @param {import('#reports/repository/port.js').ReportsRepository} params.reportsRepository
 * @param {SummaryLogsRepository} params.summaryLogsRepository
 * @param {import('#waste-records/index.js').SummaryLogRowStatesRepository} params.summaryLogRowStatesRepository
 * @param {PackagingRecyclingNotesRepository} params.packagingRecyclingNotesRepository
 * @param {RegistrationKey} params.key
 * @param {ReportRegistration} params.reportRegistration
 * @param {Year} params.year
 * @param {CadenceAccreditation} params.cadenceAccreditation
 * @param {number} params.period
 * @param {number} params.submissionNumber
 * @param {GeneratedPeriod[]} params.requiredPeriods - the ended periods of the cadence the registration owes a report for in the year
 * @param {boolean} [params.reportDataValidationEnabled]
 * @returns {Promise<(import('#reports/repository/port.js').Report | import('#reports/domain/aggregation/aggregate-report-detail.js').AggregatedReportDetail) & { canRequestResubmission: boolean, incompleteSummaryLogRows?: { total: number, issues: import('./report-mandatory/assert-report-data-complete.js').Issue[] } }>}
 */
export async function fetchOrGenerateReportForPeriod({
  reportsRepository,
  summaryLogsRepository,
  summaryLogRowStatesRepository,
  packagingRecyclingNotesRepository,
  key: { organisationNumber, registrationNumber },
  reportRegistration,
  year,
  cadenceAccreditation,
  period,
  submissionNumber,
  requiredPeriods,
  reportDataValidationEnabled
}) {
  const { cadence } = cadenceAccreditation
  const periodicReport = await reportsRepository.findPeriodicReport({
    organisationNumber,
    registrationNumber,
    year
  })

  const currentReportId = findReportIdBySubmissionNumber(
    periodicReport,
    cadence,
    period,
    submissionNumber
  )

  const storedReport = currentReportId
    ? await reportsRepository.findReportById(currentReportId)
    : null

  if (storedReport) {
    return buildStoredReportResult(storedReport, periodicReport)
  }

  assertPeriodRequired(periodicReport, requiredPeriods, year, cadence, period)

  const { latestSubmission, wasteRecordStates } = await readSubmissionRowStates(
    {
      summaryLogsRepository,
      summaryLogRowStatesRepository,
      key: { organisationNumber, registrationNumber },
      accreditation: reportRegistration.accreditation,
      year,
      periodFilter: rowStatesPeriodFilter({
        reportDataValidationEnabled,
        reportRegistration,
        cadence,
        year,
        period
      })
    }
  )

  const aggregatedReportDetail = await getAggregatedReportDetail({
    packagingRecyclingNotesRepository,
    numbers: { organisationNumber, registrationNumber },
    reportRegistration,
    year,
    cadenceAccreditation,
    period,
    wasteRecordStates,
    latestSubmission
  })

  // Attached on every generate-branch preview. The frontend controller
  // redirects to the validation-error screen unconditionally on this signal;
  // a not-yet-ended period never gets here, as it is not a required period.
  const incompleteSummaryLogRows = summariseIncompleteDataIfEnabled(
    reportDataValidationEnabled,
    wasteRecordStates,
    year
  )

  return {
    ...aggregatedReportDetail,
    canRequestResubmission: false,
    ...(incompleteSummaryLogRows && { incompleteSummaryLogRows })
  }
}

/**
 * The report source — which submission produced the current state, and when
 * it was submitted. A year with no submission yet has a null source.
 *
 * @param {KeyedSubmittedSummaryLog | null} latestSubmission
 * @returns {{ summaryLogId: SummaryLogFileId | null, lastUploadedAt: string|null }}
 */
function toSource(latestSubmission) {
  return latestSubmission === null
    ? { summaryLogId: null, lastUploadedAt: null }
    : {
        summaryLogId: latestSubmission.file.id,
        lastUploadedAt: latestSubmission.submittedAt
      }
}

/**
 * Reads a registration's waste-record states at its latest submitted summary
 * log for the year, in one head resolution so the row states and their submission metadata
 * describe the same submission — a submission committing mid-read cannot skew
 * them apart. Callers pass the result to the completeness gate and the
 * aggregation so both see identical data.
 *
 * @param {object} params
 * @param {SummaryLogsRepository} params.summaryLogsRepository
 * @param {import('#waste-records/index.js').SummaryLogRowStatesRepository} params.summaryLogRowStatesRepository
 * @param {RegistrationKey} params.key
 * @param {ReportRegistration['accreditation']} params.accreditation
 * @param {Year} params.year
 * @param {PeriodFilter | null} params.periodFilter - null reads every row
 */
async function readSubmissionRowStates({
  summaryLogsRepository,
  summaryLogRowStatesRepository,
  key: { organisationNumber, registrationNumber },
  accreditation,
  year,
  periodFilter
}) {
  const ledgerId = ledgerIdAtPath(
    { organisationNumber, registrationNumber, year },
    accreditation
  )

  const found = await summaryLogsRepository.findLatestSubmitted(ledgerId)
  const latestSubmission = found === null ? null : found.summaryLog
  const head = latestSubmission === null ? null : latestSubmission.file.id
  const wasteRecordStates =
    periodFilter === null
      ? await wasteRecordStatesForHead(
          summaryLogRowStatesRepository,
          ledgerId,
          head
        )
      : await wasteRecordStatesInPeriodForHead(
          summaryLogRowStatesRepository,
          ledgerId,
          head,
          periodFilter
        )

  return { latestSubmission, wasteRecordStates }
}

/**
 * The completeness gate checks every row, so it needs the whole year; the
 * report itself needs only the period's rows, plus undated received rows for
 * `wasteReceivedRecordsExcluded`.
 *
 * @param {object} params
 * @param {boolean | undefined} params.reportDataValidationEnabled
 * @param {ReportRegistration} params.reportRegistration
 * @param {Cadence} params.cadence
 * @param {Year} params.year
 * @param {number} params.period
 * @returns {PeriodFilter | null}
 */
function rowStatesPeriodFilter({
  reportDataValidationEnabled,
  reportRegistration,
  cadence,
  year,
  period
}) {
  if (reportDataValidationEnabled) {
    return null
  }
  const operatorCategory = reportOperatorCategory(reportRegistration)
  const { startDate, endDate } = periodBounds(cadence, year, period)
  return {
    dateFields: reportingDateFieldsFor(operatorCategory),
    startDate,
    endDate,
    undated: undatedReceivedRows(operatorCategory)
  }
}

/**
 * Aggregates a registration's waste-record states at its latest submitted
 * summary log into a report and appends issued PRN tonnage. The row states and
 * their submission metadata are read once by the caller and passed in, so the
 * completeness gate and this aggregation describe the same submission.
 * @param {object} params
 * @param {PackagingRecyclingNotesRepository} params.packagingRecyclingNotesRepository
 * @param {RegistrationKey} params.numbers
 * @param {ReportRegistration} params.reportRegistration
 * @param {Year} params.year
 * @param {CadenceAccreditation} params.cadenceAccreditation
 * @param {number} params.period
 * @param {import('#waste-records/index.js').WasteRecordState[]} params.wasteRecordStates
 * @param {KeyedSubmittedSummaryLog | null} params.latestSubmission
 * @returns {Promise<import('#reports/domain/aggregation/aggregate-report-detail.js').AggregatedReportDetail & { prn: { issuedTonnage: number } | null }>}
 */
async function getAggregatedReportDetail({
  packagingRecyclingNotesRepository,
  numbers,
  reportRegistration,
  year,
  cadenceAccreditation: { cadence, accreditationNumber },
  period,
  wasteRecordStates,
  latestSubmission
}) {
  const aggregatedReportDetail = aggregateReportDetail(wasteRecordStates, {
    operatorCategory: reportOperatorCategory(reportRegistration),
    cadence,
    year,
    period,
    source: toSource(latestSubmission),
    orsDetailsMap: orsDetailsOf(reportRegistration)
  })

  const prn = await getIssuedTonnage(packagingRecyclingNotesRepository, {
    organisationNumber: numbers.organisationNumber,
    registrationNumber: numbers.registrationNumber,
    accreditationNumber,
    startDate: aggregatedReportDetail.startDate,
    endDate: aggregatedReportDetail.endDate
  })

  return { ...aggregatedReportDetail, prn }
}

/**
 * Asserts a report can be created for the period. Loads the registration's
 * periodic reports, rejects a period with nothing stored that the registration
 * does not owe, then rejects a duplicate submission before a disallowed
 * resubmission: existence is the more fundamental precondition, so a duplicate
 * is reported as such regardless of whether a fresh create would have been
 * permitted.
 *
 * @param {object} params
 * @param {import('#reports/repository/port.js').ReportsRepository} params.reportsRepository
 * @param {RegistrationKey} params.key
 * @param {Year} params.year
 * @param {Cadence} params.cadence
 * @param {number} params.period
 * @param {number} params.submissionNumber
 * @param {GeneratedPeriod[]} params.requiredPeriods
 * @returns {Promise<void>}
 */
async function assertReportCreationAllowed({
  reportsRepository,
  key: { organisationNumber, registrationNumber },
  year,
  cadence,
  period,
  submissionNumber,
  requiredPeriods
}) {
  const periodicReport = await reportsRepository.findPeriodicReport({
    organisationNumber,
    registrationNumber,
    year
  })

  assertPeriodRequired(periodicReport, requiredPeriods, year, cadence, period)
  assertNoExistingReport(
    periodicReport,
    year,
    cadence,
    period,
    submissionNumber
  )
  assertResubmissionAllowed(
    periodicReport,
    year,
    cadence,
    period,
    submissionNumber
  )
}

/**
 * Runs the report-data completeness gate when the feature flag is on. The gate
 * checks every row in the summary log, not just the rows this report
 * aggregates, so an incomplete row from any period blocks creation; its per-row
 * policy lookup skips any processing type without rules, so the feature flag is
 * the only guard needed here.
 *
 * @param {boolean | undefined} reportDataValidationEnabled
 * @param {import('#waste-records/index.js').WasteRecordState[]} wasteRecordStates
 * @param {Year} year
 * @param {string} reference
 * @returns {void}
 */
function assertReportDataCompleteIfEnabled(
  reportDataValidationEnabled,
  wasteRecordStates,
  year,
  reference
) {
  if (reportDataValidationEnabled) {
    assertReportDataComplete(wasteRecordStates, year, reference)
  }
}

/**
 * Summarises incomplete summary-log rows for the GET report-detail preview when
 * the feature flag is on, mirroring the POST gate's issue payload without
 * throwing. Returns `null` when the flag is off — or on but nothing is missing —
 * so the generate branch attaches the field only when there is something to
 * report.
 *
 * @param {boolean | undefined} reportDataValidationEnabled
 * @param {import('#waste-records/index.js').WasteRecordState[]} wasteRecordStates
 * @param {Year} year
 * @returns {{ total: number, issues: import('./report-mandatory/assert-report-data-complete.js').Issue[] } | null}
 */
function summariseIncompleteDataIfEnabled(
  reportDataValidationEnabled,
  wasteRecordStates,
  year
) {
  if (!reportDataValidationEnabled) {
    return null
  }
  return summariseIncompleteData(wasteRecordStates, year)
}

/**
 * Creates a report for a given period. Validates the period has ended,
 * checks no report already exists, aggregates waste data, and persists.
 *
 * @param {object} params
 * @param {import('#reports/repository/port.js').ReportsRepository} params.reportsRepository
 * @param {SummaryLogsRepository} params.summaryLogsRepository
 * @param {import('#waste-records/index.js').SummaryLogRowStatesRepository} params.summaryLogRowStatesRepository
 * @param {PackagingRecyclingNotesRepository} params.packagingRecyclingNotesRepository
 * @param {RegistrationKey} params.numbers
 * @param {ReportRegistration} params.reportRegistration
 * @param {Year} params.year
 * @param {CadenceAccreditation} params.cadenceAccreditation
 * @param {number} params.period
 * @param {number} params.submissionNumber
 * @param {GeneratedPeriod[]} params.requiredPeriods - the ended periods of the cadence the registration owes a report for in the year
 * @param {import('#reports/repository/port.js').UserSummary} params.changedBy
 * @param {boolean} [params.reportDataValidationEnabled]
 * @returns {Promise<import('#reports/repository/port.js').Report>}
 */
export async function createReportForPeriod({
  reportsRepository,
  summaryLogsRepository,
  summaryLogRowStatesRepository,
  packagingRecyclingNotesRepository,
  numbers,
  reportRegistration,
  year,
  cadenceAccreditation,
  period,
  submissionNumber,
  requiredPeriods,
  changedBy,
  reportDataValidationEnabled
}) {
  const { startDate, endDate, dueDate } = getValidatedPeriodInfo(
    cadenceAccreditation.cadence,
    year,
    period
  )

  await assertReportCreationAllowed({
    reportsRepository,
    key: numbers,
    year,
    cadence: cadenceAccreditation.cadence,
    period,
    submissionNumber,
    requiredPeriods
  })

  const { latestSubmission, wasteRecordStates } = await readSubmissionRowStates(
    {
      summaryLogsRepository,
      summaryLogRowStatesRepository,
      key: numbers,
      accreditation: reportRegistration.accreditation,
      year,
      periodFilter: rowStatesPeriodFilter({
        reportDataValidationEnabled,
        reportRegistration,
        cadence: cadenceAccreditation.cadence,
        year,
        period
      })
    }
  )

  assertReportDataCompleteIfEnabled(
    reportDataValidationEnabled,
    wasteRecordStates,
    year,
    numbers.registrationNumber
  )

  const aggregatedReportData = await getAggregatedReportDetail({
    packagingRecyclingNotesRepository,
    numbers,
    reportRegistration,
    year,
    cadenceAccreditation,
    period,
    wasteRecordStates,
    latestSubmission
  })

  return reportsRepository.createReport({
    ...numbers,
    ...cadenceAccreditation,
    year,
    period,
    startDate,
    endDate,
    dueDate,
    submissionNumber,
    changedBy,
    ...buildReportData(aggregatedReportData, reportRegistration.registration)
  })
}
