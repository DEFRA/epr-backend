import { summaryLogMetrics } from '#summary-logs/application/metrics.js'
import {
  errorCodeOf,
  isFatalIssue
} from '#common/validation/validation-issues.js'
import { ROW_OUTCOME } from '#summary-logs/domain/table-schemas/validation-pipeline.js'

/** @import {PreviousYearCorrectionsAfterDeadline} from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js' */
/** @import {ValidatedWasteRecord} from '#summary-logs/application/transform-from-summary-log.js' */
/** @import {ValidationIssue, ValidationIssueLocation, ValidationIssuesCollector} from '#common/validation/validation-issues.js' */
/** @import {AffectedLaterYearRows} from '#summary-logs/domain/affected-later-year-rows-schema.js' */
/** @import {LinkedRowPosition} from './validations/cross-year/index.js' */
/** @import {ProcessingType} from '#summary-logs/domain/meta-fields.js' */
/** @import {SummaryLogStatus} from '#summary-logs/domain/status.js' */

/**
 * Records validation issue metrics grouped by severity × category
 *
 * @param {ValidationIssuesCollector} issues - Validation issues object
 * @param {string} processingType - The processing type for the metric dimension
 */
const recordValidationIssueMetrics = async (issues, processingType) => {
  const allIssues = issues.getAllIssues()
  if (allIssues.length === 0) {
    return
  }

  // Count issues by severity × category
  const counts = new Map()
  for (const issue of allIssues) {
    const key = `${issue.severity}:${issue.category}`
    counts.set(key, (counts.get(key) || 0) + 1)
  }

  // Record metrics for each combination
  await Promise.all(
    [...counts].map(([key, count]) => {
      const [severity, category] = key.split(':')
      return summaryLogMetrics.recordValidationIssues(
        {
          severity:
            /** @type {import('#summary-logs/application/metrics.js').ValidationSeverity} */ (
              severity
            ),
          category:
            /** @type {import('#summary-logs/application/metrics.js').ValidationCategory} */ (
              category
            ),
          processingType: /** @type {ProcessingType} */ (processingType)
        },
        count
      )
    })
  )
}

/**
 * Records row outcome metrics grouped by outcome
 *
 * @param {ValidatedWasteRecord[] | null} wasteRecords - Waste records with outcomes
 * @param {string} processingType - The processing type for the metric dimension
 */
const recordRowOutcomeMetrics = async (wasteRecords, processingType) => {
  if (!wasteRecords || wasteRecords.length === 0) {
    return
  }

  // Count by outcome
  const counts = {
    [ROW_OUTCOME.INCLUDED]: 0,
    [ROW_OUTCOME.EXCLUDED]: 0,
    [ROW_OUTCOME.REJECTED]: 0,
    [ROW_OUTCOME.IGNORED]: 0
  }

  for (const { outcome } of wasteRecords) {
    counts[outcome]++
  }

  // Record metrics for each outcome with non-zero count
  await Promise.all(
    Object.entries(counts)
      .filter(([, count]) => count > 0)
      .map(([outcome, count]) =>
        summaryLogMetrics.recordRowOutcome(
          {
            outcome:
              /** @type {import('#summary-logs/application/metrics.js').RowOutcome} */ (
                outcome
              ),
            processingType: /** @type {ProcessingType} */ (processingType)
          },
          count
        )
      )
  )
}

/** @param {ValidationIssueLocation} location */
const rowKeyOf = ({ table, row }) => `${table}:${row}`

/** @param {ValidationIssue} issue */
const rowKeyOfIssue = (issue) => rowKeyOf(issue.context?.location ?? {})

/**
 * How many linked rows each fatal error code rejects; a row counts once per code.
 * Error-severity issues only exclude a row, so they are not rejections.
 *
 * @param {{ linkedRows: readonly LinkedRowPosition[], issues: readonly ValidationIssue[] }} params
 * @returns {Map<string, number>}
 */
export const rejectedLinkedRowCountByErrorCode = ({ linkedRows, issues }) => {
  const linkedRowKeys = new Set(linkedRows.map(rowKeyOf))
  const rejectionsOfLinkedRows = issues.filter(
    (issue) => isFatalIssue(issue) && linkedRowKeys.has(rowKeyOfIssue(issue))
  )
  return new Map(
    [...Map.groupBy(rejectionsOfLinkedRows, errorCodeOf)].map(
      ([errorCode, rejections]) => [
        errorCode,
        new Set(rejections.map(rowKeyOfIssue)).size
      ]
    )
  )
}

/**
 * @param {{
 *   linkedRows: readonly LinkedRowPosition[],
 *   issues: ValidationIssuesCollector,
 *   processingType: ProcessingType
 * }} params
 */
const recordLinkedRowMetrics = async ({
  linkedRows,
  issues,
  processingType
}) => {
  if (linkedRows.length === 0) {
    return
  }
  await summaryLogMetrics.recordLinkedRows(
    { processingType },
    linkedRows.length
  )
  const rejectedCountByErrorCode = rejectedLinkedRowCountByErrorCode({
    linkedRows,
    issues: issues.getAllIssues()
  })
  await Promise.all(
    [...rejectedCountByErrorCode].map(([errorCode, count]) =>
      summaryLogMetrics.recordRejectedLinkedRows(
        { processingType, errorCode },
        count
      )
    )
  )
}

/**
 * @param {AffectedLaterYearRows | null} affectedLaterYearRows
 * @param {ProcessingType} processingType
 */
export const recordAffectedLaterYearRowsMetric = async (
  affectedLaterYearRows,
  processingType
) => {
  if (!affectedLaterYearRows?.count) {
    return
  }
  await summaryLogMetrics.recordAffectedLaterYearRows(
    { processingType },
    affectedLaterYearRows.count
  )
}

/**
 * @param {PreviousYearCorrectionsAfterDeadline | null} previousYearCorrectionsAfterDeadline
 * @param {ProcessingType} processingType
 */
export const recordPreviousYearCorrectionsAfterDeadlineMetric = async (
  previousYearCorrectionsAfterDeadline,
  processingType
) => {
  if (!previousYearCorrectionsAfterDeadline?.count) {
    return
  }
  await summaryLogMetrics.recordPreviousYearCorrectionsAfterDeadline(
    { processingType },
    previousYearCorrectionsAfterDeadline.count
  )
}

/**
 * Records all validation-related metrics.
 *
 * @param {Object} params
 * @param {ValidationIssuesCollector} params.issues
 * @param {ProcessingType} params.processingType
 * @param {SummaryLogStatus} params.status
 * @param {number} params.validationDurationMs
 * @param {ValidatedWasteRecord[]} params.wasteBalanceRecords
 * @param {readonly LinkedRowPosition[]} params.linkedRows
 */
export const recordValidationMetrics = async ({
  issues,
  processingType,
  status,
  validationDurationMs,
  wasteBalanceRecords,
  linkedRows
}) => {
  await summaryLogMetrics.recordValidationDuration(
    { processingType },
    validationDurationMs
  )
  await summaryLogMetrics.recordStatusTransition({ status, processingType })
  await recordValidationIssueMetrics(issues, processingType)
  await recordRowOutcomeMetrics(wasteBalanceRecords, processingType)
  await recordLinkedRowMetrics({ linkedRows, issues, processingType })
}
