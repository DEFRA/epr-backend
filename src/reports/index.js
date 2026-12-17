/**
 * Reports
 *
 * The periodic reports that operators submit for each registration and
 * accreditation, with the reporting periods, the rules that decide which
 * periods are required, and the checks on a report's completeness. Its README
 * names the module's entry points.
 *
 * @module reports
 */

export { errorCodes } from './enums/error-codes.js'

export {
  CADENCE,
  cadenceAccreditationFor,
  cadenceFor
} from './domain/cadence.js'
export {
  OPERATOR_CATEGORY,
  reportOperatorCategory
} from './domain/operator-category.js'
export { periodKey } from './domain/period-key.js'
export { periodRefSchema } from './domain/period-ref.schema.js'
export {
  periodForDate,
  reportedPeriodForDate
} from './domain/period-for-date.js'
export { MONTHLY_PERIODS, QUARTERLY_PERIODS } from './domain/period-labels.js'
export { periodBounds } from './domain/reporting-period.js'
export { registrationKey } from './domain/registration-key.js'
export { REPORT_STATUS, REPORT_STATUS_SLOT } from './domain/report-status.js'
export { generateAllPeriodsForYear } from './domain/generate-reporting-periods.js'
export { filterPeriodsFromDate } from './domain/filter-periods-from-date.js'
export {
  mergeReportingPeriods,
  selectSubmittedReports
} from './domain/merge-reporting-periods.js'
export { periodicReportForYear } from './domain/periodic-report-for-year.js'
export { latestSubmitted } from './domain/build-calendar-periods.js'
export { findPeriodSlot } from './domain/find-period-slot.js'
export {
  buildSubmittedPeriods,
  isDateInSubmittedPeriod
} from './domain/submitted-periods.js'
export { orsDetailsOf } from './domain/ors-details.js'
export { aggregateReportDetail } from './domain/aggregation/aggregate-report-detail.js'
export { reportingDateFieldsFor } from './domain/aggregation/fields-by-operator-category.js'
export { diffReports } from './domain/resubmission/reported-data-equivalence.js'
export { reportMandatoryPolicyFor } from './domain/report-mandatory/index.js'

export {
  generateReportCompliance,
  groupByRegistration
} from './application/report-compliance.js'
export { reportableRegistrations } from './application/reportable-registrations.js'
export {
  createReportForPeriod,
  createReportsService
} from './application/report-service.js'
export { createOnPrnCancelled } from './application/prn-cancellation-events.js'
export { createOnSummaryLogUploaded } from './application/summary-log-events.js'

/** @typedef {import('./domain/cadence.js').Cadence} Cadence */
/** @typedef {import('./domain/compliance-reporting-periods.js').CompliancePeriod} CompliancePeriod */
/** @typedef {import('./domain/operator-category.js').OperatorCategory} OperatorCategory */
/** @typedef {import('./domain/report-status.js').ReportStatus} ReportStatus */
/** @typedef {import('./domain/operator-category.js').ReportRegistration} ReportRegistration */
/** @typedef {import('./domain/period-key.js').PeriodRef} PeriodRef */
/** @typedef {import('./domain/ors-details.js').OrsDetails} OrsDetails */
/** @typedef {import('./domain/aggregation/aggregate-report-detail.js').ReportableWasteRecordState} ReportableWasteRecordState */
/** @typedef {import('./domain/aggregation/aggregate-report-detail.js').AggregatedExportActivity} AggregatedExportActivity */
/** @typedef {import('./domain/aggregation/aggregate-report-detail.js').AggregatedRecyclingActivity} AggregatedRecyclingActivity */
/** @typedef {import('./domain/aggregation/aggregate-report-detail.js').AggregatedWasteSent} AggregatedWasteSent */
/** @typedef {import('./application/report-compliance.js').ReportComplianceData} ReportComplianceData */
/** @typedef {import('./application/report-compliance.js').ReportComplianceEntry} ReportComplianceEntry */
/** @typedef {import('./application/report-service.js').ReportsService} ReportsService */
/** @typedef {import('./application/prn-cancellation-events.js').OnPrnCancelled} OnPrnCancelled */
/** @typedef {import('./application/prn-cancellation-events.js').PrnCancelledParams} PrnCancelledParams */
/** @typedef {import('./application/summary-log-events.js').OnSummaryLogUploaded} OnSummaryLogUploaded */
/** @typedef {import('./repository/port.js').CreateReportBase} CreateReportBase */
/** @typedef {import('./repository/port.js').CreateReportParams} CreateReportParams */
/** @typedef {import('./repository/port.js').PeriodicReport} PeriodicReport */
/** @typedef {import('./repository/port.js').RegistrationKey} RegistrationKey */
/** @typedef {import('./repository/port.js').Report} Report */
/** @typedef {import('./repository/port.js').ReportPerPeriod} ReportPerPeriod */
/** @typedef {import('./repository/port.js').ReportsRepository} ReportsRepository */
/** @typedef {import('./repository/port.js').ReportSummary} ReportSummary */
