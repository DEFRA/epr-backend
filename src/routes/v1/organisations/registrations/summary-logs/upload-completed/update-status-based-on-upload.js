/** @import {SummaryLogId} from '#domain/summary-logs/ids.js' */
import { StatusCodes } from 'http-status-codes'
import Boom from '@hapi/boom'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import {
  calculateExpiresAt,
  createRejectedValidation,
  determineStatusFromUpload,
  NO_PRIOR_SUBMISSION,
  SUMMARY_LOG_STATUS,
  transitionStatus,
  UPLOAD_STATUS
} from '#domain/summary-logs/status.js'
import { summaryLogKeyOf } from '#domain/summary-logs/numbers.js'

/** @import { TypedLogger } from '#common/hapi-types.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { RequiredNumbers } from '#domain/organisations/numbers.js' */
/** @import { SummaryLog, SummaryLogFile } from '#domain/summary-logs/model.js' */
/** @import { SummaryLogsRepository } from '#summary-logs/repository/port.js' */
/** @import { SummaryLogUpload } from './year-post.schema.js' */

/**
 * @typedef {{ year: Year, numbers: RequiredNumbers }} UploadLocation
 */

/**
 * @param {SummaryLogUpload} upload
 * @param {SummaryLogFile} [existingFile]
 * @returns {SummaryLogFile}
 */
export const buildFileData = (upload, existingFile) => {
  const { fileId, filename, fileStatus, s3Bucket, s3Key } = upload

  const fileData = { ...existingFile, id: fileId, name: filename }

  if (fileStatus === UPLOAD_STATUS.COMPLETE) {
    return { ...fileData, status: fileStatus, uri: `s3://${s3Bucket}/${s3Key}` }
  }

  return { ...fileData, status: fileStatus }
}

/**
 * @param {SummaryLogUpload} upload
 * @param {SummaryLogFile} [existingFile]
 * @returns {Omit<SummaryLog, 'year' | 'accreditationNumber'>}
 */
const buildSummaryLogData = (upload, existingFile) => {
  const status = determineStatusFromUpload(upload.fileStatus)

  /** @type {Omit<SummaryLog, 'year' | 'accreditationNumber'>} */
  const data = {
    status,
    expiresAt: calculateExpiresAt(status),
    createdAt: new Date().toISOString(),
    file: buildFileData(upload, existingFile)
  }

  if (status === SUMMARY_LOG_STATUS.REJECTED) {
    data.validation = createRejectedValidation(upload.errorMessage)
  }

  return data
}

/**
 * The prior submission a validating summary log is checked against: only
 * meaningful while it's about to be validated, since it drives whether that
 * validation flags restated periods as stale.
 *
 * @param {SummaryLogsRepository} summaryLogsRepository
 * @param {SummaryLog} summaryLog
 * @returns {Promise<SummaryLog['validatedAgainstSummaryLogId']>}
 */
const validatedAgainstSummaryLogIdFor = async (
  summaryLogsRepository,
  summaryLog
) => {
  if (summaryLog.status !== SUMMARY_LOG_STATUS.VALIDATING) {
    return undefined
  }

  const latestSubmitted = await summaryLogsRepository.findLatestSubmitted(
    summaryLogKeyOf(summaryLog)
  )
  return latestSubmitted?.id ?? NO_PRIOR_SUBMISSION
}

/**
 * @param {SummaryLogsRepository} summaryLogsRepository
 * @param {SummaryLogId} summaryLogId
 * @param {SummaryLogUpload} upload
 * @param {UploadLocation} location
 * @returns {Promise<number>} The version written
 */
const insertNewSummaryLog = async (
  summaryLogsRepository,
  summaryLogId,
  upload,
  { year, numbers }
) => {
  /** @type {SummaryLog} */
  const summaryLog = {
    ...buildSummaryLogData(upload),
    year,
    ...numbers
  }

  const validatedAgainstSummaryLogId = await validatedAgainstSummaryLogIdFor(
    summaryLogsRepository,
    summaryLog
  )
  if (validatedAgainstSummaryLogId !== undefined) {
    summaryLog.validatedAgainstSummaryLogId = validatedAgainstSummaryLogId
  }

  return summaryLogsRepository.insert(summaryLogId, summaryLog)
}

/**
 * @param {SummaryLogsRepository} summaryLogsRepository
 * @param {SummaryLogId} summaryLogId
 * @param {SummaryLogUpload} upload
 * @param {TypedLogger} logger
 * @param {UploadLocation} location
 * @returns {Promise<{ status: string, version: number }>} The new status,
 *   and the version of the write that set it
 */
export const updateStatusBasedOnUpload = async (
  summaryLogsRepository,
  summaryLogId,
  upload,
  logger,
  location
) => {
  const existing = await summaryLogsRepository.findById(summaryLogId)
  const newStatus = determineStatusFromUpload(upload.fileStatus)

  if (existing) {
    const { version, summaryLog } = existing
    try {
      transitionStatus(summaryLog, newStatus)
    } catch (caught) {
      const error = /** @type {Error} */ (caught)
      logger.error({
        message: error.message,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE,
          reference: summaryLogId
        },
        http: {
          response: {
            status_code: StatusCodes.CONFLICT
          }
        }
      })

      throw Boom.conflict(error.message)
    }

    const updates = buildSummaryLogData(upload, summaryLog.file)
    const written = await summaryLogsRepository.update(
      summaryLogId,
      version,
      updates
    )
    return { status: newStatus, version: written.version }
  }

  return {
    status: newStatus,
    version: await insertNewSummaryLog(
      summaryLogsRepository,
      summaryLogId,
      upload,
      location
    )
  }
}
