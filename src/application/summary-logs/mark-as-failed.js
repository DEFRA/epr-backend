/** @import {SummaryLogId} from '#domain/summary-logs/ids.js' */
import {
  PROCESSING_STATUSES,
  SUBMISSION_PROCESSING_STATUSES,
  SUMMARY_LOG_STATUS,
  transitionStatus
} from '#domain/summary-logs/status.js'
import { SUMMARY_LOG_META_FIELDS } from '#domain/summary-logs/meta-fields.js'
import { summaryLogMetrics } from './metrics.js'

/**
 * @import { SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { TypedLogger } from '#common/hapi-types.js'
 */

/**
 * Marks a summary log as validation_failed if it's still in a processing state.
 * Used as a "safety net" when processing fails unexpectedly.
 *
 * @param {SummaryLogId} summaryLogId
 * @param {number} minimumVersion The version the failed command was given,
 *   which the summary log is read at
 * @param {SummaryLogsRepository} repository
 * @param {TypedLogger} logger
 * @returns {Promise<void>}
 */
export const markAsValidationFailed = async (
  summaryLogId,
  minimumVersion,
  repository,
  logger
) => {
  try {
    const { version, summaryLog } = await repository.findById(
      summaryLogId,
      minimumVersion
    )

    if (!PROCESSING_STATUSES.includes(summaryLog.status)) {
      return
    }

    await repository.update(
      summaryLogId,
      version,
      transitionStatus(summaryLog, SUMMARY_LOG_STATUS.VALIDATION_FAILED)
    )

    await summaryLogMetrics.recordStatusTransition({
      status: SUMMARY_LOG_STATUS.VALIDATION_FAILED,
      processingType: summaryLog.meta?.[SUMMARY_LOG_META_FIELDS.PROCESSING_TYPE]
    })
  } catch (err) {
    logger.error({
      err,
      message: `Failed to mark summary log as validation_failed, summaryLogId=${summaryLogId}`
    })
  }
}

/**
 * Marks a summary log as submission_failed if it's still in submitting state.
 * Used as a "safety net" when processing fails unexpectedly.
 *
 * @param {SummaryLogId} summaryLogId
 * @param {number} minimumVersion The version the failed command was given,
 *   which the summary log is read at
 * @param {SummaryLogsRepository} repository
 * @param {TypedLogger} logger
 * @returns {Promise<void>}
 */
export const markAsSubmissionFailed = async (
  summaryLogId,
  minimumVersion,
  repository,
  logger
) => {
  try {
    const { version, summaryLog } = await repository.findById(
      summaryLogId,
      minimumVersion
    )

    if (!SUBMISSION_PROCESSING_STATUSES.includes(summaryLog.status)) {
      return
    }

    await repository.update(
      summaryLogId,
      version,
      transitionStatus(summaryLog, SUMMARY_LOG_STATUS.SUBMISSION_FAILED)
    )

    await summaryLogMetrics.recordStatusTransition({
      status: SUMMARY_LOG_STATUS.SUBMISSION_FAILED,
      processingType: summaryLog.meta?.[SUMMARY_LOG_META_FIELDS.PROCESSING_TYPE]
    })
  } catch (err) {
    logger.error({
      err,
      message: `Failed to mark summary log as submission_failed, summaryLogId=${summaryLogId}`
    })
  }
}
