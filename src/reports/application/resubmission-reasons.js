import {
  buildFiguresContext,
  compareSubmittedReport
} from '#summary-logs/application/periods-requiring-resubmission.js'
import { reportOperatorCategory } from '#reports/domain/operator-category.js'
import { toPerson } from '#reports/domain/person.js'
import { sectionDifferences } from '#reports/domain/resubmission/section-differences.js'
import { SUMMARY_LOG_STATUS } from '#summary-logs/domain/status.js'
import { wasteRecordStatesForHead } from '#waste-records/index.js'

/**
 * @import { SummaryLogFileId, SummaryLogId } from '#summary-logs/domain/ids.js'
 * @import { PeriodRef } from '#reports/domain/period-key.js'
 * @import { ReportRegistration } from '#reports/domain/operator-category.js'
 * @import { Report, ReportResubmissionRequired } from '#reports/repository/port.js'
 * @import { KeyedSubmittedSummaryLogWithId, KeyedSummaryLogWithId, SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/index.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/index.js'
 *
 * @typedef {{ summaryLogId: SummaryLogId | null, fileId: SummaryLogFileId, submittedAt: string | null }} SummaryLogReference
 */

/**
 * Why a flagged report requires resubmission, and what changed since it was
 * submitted: up to the latest summary log, or for a resubmitted report up to
 * the summary log it was flagged on. Worked out on demand: nothing is stored.
 *
 * @param {object} params
 * @param {Report} params.report
 * @param {ReportResubmissionRequired} params.resubmissionRequired
 * @param {string | null} params.resubmittedAt - when a later submission was submitted, null while awaiting resubmission
 * @param {PeriodRef} params.period
 * @param {ReportRegistration} params.reportRegistration
 * @param {WasteBalanceLedgerId} params.ledgerId
 * @param {SummaryLogsRepository} params.summaryLogsRepository
 * @param {SummaryLogRowStatesRepository} params.summaryLogRowStatesRepository
 */
export const resubmissionReasonsFor = async ({
  report,
  resubmissionRequired,
  resubmittedAt,
  period,
  reportRegistration,
  ledgerId,
  summaryLogsRepository,
  summaryLogRowStatesRepository
}) => {
  const summaryLogs = await summaryLogsRepository.findAll(ledgerId)
  const referenceTo = summaryLogReferencer(summaryLogs)

  const latest = resubmittedAt
    ? flaggedOnReference(resubmissionRequired, summaryLogs, referenceTo)
    : await latestSubmittedReference(summaryLogsRepository, ledgerId)
  const latestRowStates = await wasteRecordStatesForHead(
    summaryLogRowStatesRepository,
    ledgerId,
    latest?.fileId ?? null
  )
  const comparison = await compareSubmittedReport({
    period,
    report,
    context: buildFiguresContext({
      registration: reportRegistration,
      newHeadRowStates: latestRowStates,
      summaryLogRowStatesRepository,
      ledgerId
    })
  })

  const flagged = flaggedBecause(resubmissionRequired, referenceTo)
  if ('cannotCompare' in comparison) {
    return {
      flaggedBecause: flagged,
      resubmittedAt,
      changesSinceSubmission: {
        cannotCompare: comparison.cannotCompare,
        reportSource: sourceReference(
          comparison.baseline.sourceSummaryLogId,
          referenceTo
        ),
        latest
      }
    }
  }

  const sourceFileId = comparison.baseline.sourceSummaryLogId
  return {
    flaggedBecause: flagged,
    resubmittedAt,
    changesSinceSubmission: {
      reportSource: sourceReference(sourceFileId, referenceTo),
      latest,
      changedFields: comparison.changedFields,
      sections: sectionDifferences({
        operatorCategory: reportOperatorCategory(reportRegistration),
        period,
        before: await wasteRecordStatesForHead(
          summaryLogRowStatesRepository,
          ledgerId,
          sourceFileId
        ),
        after: latestRowStates
      })
    }
  }
}

/**
 * Resolves the file ids the flag and the report source record to summary logs
 * of the ledger.
 *
 * @param {KeyedSummaryLogWithId[]} summaryLogs
 * @returns {(fileId: SummaryLogFileId) => SummaryLogReference}
 */
const summaryLogReferencer = (summaryLogs) => {
  const known = new Map(
    summaryLogs.map(({ id, summaryLog }) => [
      summaryLog.file.id,
      { id, summaryLog }
    ])
  )
  return (fileId) => {
    const found = known.get(fileId)
    return {
      summaryLogId: found?.id ?? null,
      fileId,
      submittedAt: found?.summaryLog.submittedAt ?? null
    }
  }
}

/**
 * @param {SummaryLogsRepository} summaryLogsRepository
 * @param {WasteBalanceLedgerId} ledgerId
 * @returns {Promise<SummaryLogReference | null>}
 */
const latestSubmittedReference = async (summaryLogsRepository, ledgerId) => {
  const found = await summaryLogsRepository.findLatestSubmitted(ledgerId)
  return found === null ? null : submittedReference(found)
}

/**
 * @param {KeyedSubmittedSummaryLogWithId} submitted
 * @returns {SummaryLogReference}
 */
const submittedReference = ({ id, summaryLog }) => ({
  summaryLogId: id,
  fileId: summaryLog.file.id,
  submittedAt: summaryLog.submittedAt
})

/**
 * The summary log a resubmitted report was flagged on. A restating upload
 * re-flags the report until it is resubmitted, so it is always the later of
 * the two reasons.
 *
 * @param {ReportResubmissionRequired} resubmissionRequired
 * @param {KeyedSummaryLogWithId[]} summaryLogs
 * @param {(fileId: SummaryLogFileId) => SummaryLogReference} referenceTo
 * @returns {SummaryLogReference | null}
 */
const flaggedOnReference = (
  { closedPeriodRestated, operatorRequested },
  summaryLogs,
  referenceTo
) =>
  closedPeriodRestated
    ? referenceTo(closedPeriodRestated.summaryLogId)
    : latestSubmittedBy(
        summaryLogs,
        /** @type {NonNullable<typeof operatorRequested>} */ (operatorRequested)
          .requestedAt
      )

/**
 * @param {KeyedSummaryLogWithId[]} summaryLogs - newest first
 * @param {string} at
 * @returns {SummaryLogReference | null}
 */
const latestSubmittedBy = (summaryLogs, at) => {
  const found = summaryLogs
    .filter(isSubmitted)
    .find(
      ({ summaryLog }) => Date.parse(summaryLog.submittedAt) <= Date.parse(at)
    )
  return found ? submittedReference(found) : null
}

/**
 * @param {KeyedSummaryLogWithId} entry
 * @returns {entry is KeyedSubmittedSummaryLogWithId}
 */
const isSubmitted = (entry) =>
  entry.summaryLog.status === SUMMARY_LOG_STATUS.SUBMITTED

/**
 * @param {SummaryLogFileId | null | undefined} fileId - none when the report was built from no summary log
 * @param {(fileId: SummaryLogFileId) => SummaryLogReference} referenceTo
 */
const sourceReference = (fileId, referenceTo) =>
  fileId ? referenceTo(fileId) : null

/** @param {SummaryLogReference} reference */
const restatingSummaryLog = ({ summaryLogId, fileId }) => ({
  summaryLogId,
  fileId
})

/**
 * How each reason a report can require resubmission is served. A reason added
 * to `ReportResubmissionRequired` fails the type check until it has one here.
 *
 * @type {{
 *   [Reason in keyof ReportResubmissionRequired]-?: (
 *     value: NonNullable<ReportResubmissionRequired[Reason]>,
 *     referenceTo: (fileId: SummaryLogFileId) => SummaryLogReference
 *   ) => object
 * }}
 */
const REASON_PRESENTERS = {
  closedPeriodRestated: ({ uploadedAt, summaryLogId }, referenceTo) => ({
    uploadedAt,
    summaryLog: restatingSummaryLog(referenceTo(summaryLogId))
  }),
  operatorRequested: ({ requestedAt, requestedBy }) => ({
    requestedAt,
    requestedBy: toPerson(requestedBy)
  })
}

/**
 * @param {ReportResubmissionRequired} resubmissionRequired
 * @param {(fileId: SummaryLogFileId) => SummaryLogReference} referenceTo
 */
const flaggedBecause = (resubmissionRequired, referenceTo) =>
  Object.fromEntries(
    Object.entries(resubmissionRequired).map(([reason, value]) => [
      reason,
      REASON_PRESENTERS[reason](value, referenceTo)
    ])
  )
