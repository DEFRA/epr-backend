import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from '#common/helpers/json-api-failure.js'
import { isUploadedRegisteredOnly } from '#summary-logs/domain/numbers.js'
import {
  SUMMARY_LOG_UPLOAD_WINDOW_STATUS,
  summaryLogUploadWindow
} from '#summary-logs/domain/upload-window.js'

/** @import { SummaryLog, SummaryLogAccreditation } from '#summary-logs/domain/model.js' */
/** @import { SummaryLogUploadsClosedMeta } from '#summary-logs/domain/upload-window.js' */

const SUMMARY_LOG_UPLOADS_CLOSED = 'summary-log-uploads-closed'

/**
 * Refuses creating or submitting a summary log once its year's upload window
 * has closed (ADR 0064).
 *
 * @param {Pick<SummaryLog, 'year'> & SummaryLogAccreditation} summaryLog
 */
export const assertSummaryLogUploadsOpen = (summaryLog) => {
  const window = summaryLogUploadWindow(
    summaryLog.year,
    isUploadedRegisteredOnly(summaryLog),
    new Date()
  )
  if (window.status === SUMMARY_LOG_UPLOAD_WINDOW_STATUS.CLOSED) {
    /** @type {SummaryLogUploadsClosedMeta} */
    const meta = { reason: window.reason, period: window.period }
    throw jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: SUMMARY_LOG_UPLOADS_CLOSED,
        title: 'Summary log uploads for this year have closed',
        meta
      }
    ])
  }
}
