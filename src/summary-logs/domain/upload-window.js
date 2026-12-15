import { isStillCorrectable, lastCorrectionDay } from './correction-deadline.js'

/** @import { CalendarDate } from '#common/helpers/date-formatter.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

/** Open: a client treats any status but `open` as closed (ADR 0064). */
export const SUMMARY_LOG_UPLOAD_WINDOW_STATUS = Object.freeze(
  /** @type {const} */ ({ OPEN: 'open', CLOSED: 'closed' })
)

/** @typedef {(typeof SUMMARY_LOG_UPLOAD_WINDOW_STATUS)[keyof typeof SUMMARY_LOG_UPLOAD_WINDOW_STATUS]} SummaryLogUploadWindowStatus */

/** Open: more reasons may close a window later. */
export const SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON = Object.freeze(
  /** @type {const} */ ({ DEADLINE_PASSED: 'deadlinePassed' })
)

/** @typedef {(typeof SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON)[keyof typeof SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON]} SummaryLogUploadWindowClosedReason */

/**
 * The last day uploads are accepted, inclusive.
 *
 * @typedef {{ to: CalendarDate }} SummaryLogUploadPeriod
 */

/**
 * @typedef {{
 *   status: typeof SUMMARY_LOG_UPLOAD_WINDOW_STATUS.OPEN,
 *   period: SummaryLogUploadPeriod
 * }} OpenSummaryLogUploadWindow
 */

/**
 * @typedef {{
 *   status: typeof SUMMARY_LOG_UPLOAD_WINDOW_STATUS.CLOSED,
 *   reason: typeof SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON.DEADLINE_PASSED,
 *   period: SummaryLogUploadPeriod
 * }} ClosedSummaryLogUploadWindow
 */

/** @typedef {OpenSummaryLogUploadWindow | ClosedSummaryLogUploadWindow} SummaryLogUploadWindow */

/**
 * What a refusal says about the closed window (ADR 0064).
 *
 * @typedef {Pick<ClosedSummaryLogUploadWindow, 'reason' | 'period'>} SummaryLogUploadsClosedMeta
 */

/**
 * Whether summary logs for `year` can be uploaded and submitted at
 * `requestedAt`.
 *
 * @param {Year} year
 * @param {boolean} registeredOnly
 * @param {Date} requestedAt
 * @returns {SummaryLogUploadWindow}
 */
export const summaryLogUploadWindow = (year, registeredOnly, requestedAt) => {
  const period = { to: lastCorrectionDay(year, registeredOnly) }
  return isStillCorrectable(year, registeredOnly, requestedAt)
    ? { status: SUMMARY_LOG_UPLOAD_WINDOW_STATUS.OPEN, period }
    : {
        status: SUMMARY_LOG_UPLOAD_WINDOW_STATUS.CLOSED,
        reason: SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON.DEADLINE_PASSED,
        period
      }
}
