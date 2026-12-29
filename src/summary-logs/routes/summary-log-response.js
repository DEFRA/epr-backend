import { SUMMARY_LOG_STATUS } from '#summary-logs/domain/status.js'
import { extractResponseMetaFields } from '#summary-logs/domain/extract-response-meta-fields.js'
import { emptyLoadsByReportingPeriod } from '#summary-logs/domain/loads-by-period-status-schema.js'
import { LEDGER_ACCREDITATION_KIND } from '#domain/organisations/model.js'
import { isUploadedRegisteredOnly } from '#summary-logs/domain/numbers.js'
import { transformValidationResponse } from './transform-validation-response.js'

/** @import { SummaryLog } from '#summary-logs/domain/model.js' */

/** @param {SummaryLog} summaryLog */
const ledgerAccreditationOf = (summaryLog) =>
  isUploadedRegisteredOnly(summaryLog)
    ? { kind: LEDGER_ACCREDITATION_KIND.REGISTERED_ONLY }
    : {
        kind: LEDGER_ACCREDITATION_KIND.ACCREDITED,
        accreditationNumber: summaryLog.accreditationNumber
      }

/**
 * The summary log document as the API answers it, per `summaryLogResponseSchema`.
 *
 * @param {SummaryLog} summaryLog
 */
export const toSummaryLogResponse = (summaryLog) => ({
  status: summaryLog.status,
  ...transformValidationResponse(summaryLog.validation),
  ...(summaryLog.loads && { loads: summaryLog.loads }),
  ...((summaryLog.status === SUMMARY_LOG_STATUS.VALIDATED ||
    summaryLog.status === SUMMARY_LOG_STATUS.SUBMITTED) && {
    loadsByReportingPeriod:
      summaryLog.loadsByReportingPeriod ?? emptyLoadsByReportingPeriod()
  }),
  ...(summaryLog.affectedLaterYearRows && {
    affectedLaterYearRows: summaryLog.affectedLaterYearRows
  }),
  ...(summaryLog.previousYearCorrectionsAfterDeadline && {
    previousYearCorrectionsAfterDeadline:
      summaryLog.previousYearCorrectionsAfterDeadline
  }),
  year: summaryLog.year,
  ledgerAccreditation: ledgerAccreditationOf(summaryLog),
  ...extractResponseMetaFields(summaryLog.meta)
})
