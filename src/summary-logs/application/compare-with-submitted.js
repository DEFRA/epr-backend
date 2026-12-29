import { classifyLoads, fetchPeriodicReport } from './classify-and-persist.js'
import { withPeriodsRequiringResubmission } from './periods-requiring-resubmission.js'
import { loadSubmittedRowStatesByKey } from './submitted-row-states-by-key.js'
import { affectedLaterYearRowsOf } from './affected-later-year-rows.js'
import { previousYearCorrectionsAfterDeadlineOf } from './previous-year-corrections-after-deadline.js'

/**
 * What this upload changes compared with the registration's submitted rows
 * and periodic reports, ready to persist.
 */
export const compareWithSubmitted = async ({
  status,
  summaryLogId,
  processingType,
  wasteBalanceRecords,
  wasteRecords,
  rowsCorrectedAfterDeadline,
  registration,
  classificationContext,
  summaryLog,
  organisationReadRepository,
  summaryLogRowStatesRepository,
  ledgerRepository,
  reportsService,
  logger
}) => {
  const periodicReport = await fetchPeriodicReport({
    registration,
    status,
    summaryLog,
    reportsService
  })

  const submittedRowStatesByKey = await loadSubmittedRowStatesByKey({
    ledgerRepository,
    summaryLogRowStatesRepository,
    summaryLog
  })

  const { loads, loadsByReportingPeriod, recordChanges } = classifyLoads({
    status,
    wasteBalanceRecords,
    wasteRecords,
    periodicReport,
    classificationContext,
    registration,
    submittedRowStatesByKey
  })

  const withResubmissions = await withPeriodsRequiringResubmission({
    loadsByReportingPeriod,
    periodicReport,
    wasteRecords,
    registration,
    classificationContext,
    summaryLog,
    summaryLogId,
    reportsService,
    summaryLogRowStatesRepository,
    logger
  })

  const affectedLaterYearRows = await affectedLaterYearRowsOf({
    processingType,
    recordChanges,
    summaryLog,
    organisationReadRepository,
    ledgerRepository,
    summaryLogRowStatesRepository
  })

  const previousYearCorrectionsAfterDeadline =
    previousYearCorrectionsAfterDeadlineOf({
      summaryLogYear: summaryLog.year,
      classificationContext,
      recordChanges,
      submittedRowStatesByKey,
      wasteRecords,
      rowsCorrectedAfterDeadline
    })

  return {
    loads,
    loadsByReportingPeriod: withResubmissions,
    affectedLaterYearRows,
    previousYearCorrectionsAfterDeadline,
    recordChanges
  }
}
