import {
  buildFiguresContext,
  compareSubmittedReport
} from '#application/summary-logs/periods-requiring-resubmission.js'
import { reportOperatorCategory } from '#reports/domain/operator-category.js'
import { toPerson } from '#reports/domain/person.js'
import { sectionDifferences } from '#reports/domain/resubmission/section-differences.js'
import { wasteRecordStatesForHead } from '#waste-records/application/read-summary-log-row-states.js'

/**
 * @import { SummaryLogFileId, SummaryLogId } from '#domain/summary-logs/ids.js'
 * @import { PeriodRef } from '#reports/domain/period-key.js'
 * @import { ReportRegistration } from '#reports/domain/operator-category.js'
 * @import { Report, ReportResubmissionRequired } from '#reports/repository/port.js'
 * @import { SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 *
 * @typedef {{ summaryLogId: SummaryLogId | null, fileId: SummaryLogFileId, submittedAt: string | null }} SummaryLogReference
 */

/**
 * Why a flagged report requires resubmission, and what changed since it was
 * submitted. Worked out on demand: nothing is stored.
 *
 * @param {object} params
 * @param {Report} params.report
 * @param {ReportResubmissionRequired} params.resubmissionRequired
 * @param {PeriodRef} params.period
 * @param {ReportRegistration} params.reportRegistration
 * @param {WasteBalanceLedgerId} params.ledgerId
 * @param {SummaryLogsRepository} params.summaryLogsRepository
 * @param {SummaryLogRowStatesRepository} params.summaryLogRowStatesRepository
 */
export const resubmissionReasonsFor = async ({
  report,
  resubmissionRequired,
  period,
  reportRegistration,
  ledgerId,
  summaryLogsRepository,
  summaryLogRowStatesRepository
}) => {
  const referenceTo = await summaryLogReferencer(
    summaryLogsRepository,
    ledgerId
  )

  const latest = await latestSubmittedReference(summaryLogsRepository, ledgerId)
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
 * @param {SummaryLogsRepository} summaryLogsRepository
 * @param {WasteBalanceLedgerId} ledgerId
 * @returns {Promise<(fileId: SummaryLogFileId) => SummaryLogReference>}
 */
const summaryLogReferencer = async (summaryLogsRepository, ledgerId) => {
  const known = new Map(
    (await summaryLogsRepository.findAll(ledgerId)).map(
      ({ id, summaryLog }) => [summaryLog.file.id, { id, summaryLog }]
    )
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
  return found === null
    ? null
    : {
        summaryLogId: found.id,
        fileId: found.summaryLog.file.id,
        submittedAt: found.summaryLog.submittedAt
      }
}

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
