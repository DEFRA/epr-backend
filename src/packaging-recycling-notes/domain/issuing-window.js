import { isRelevantYearOpen } from './closed-year.js'
import { lastDayOfRelevantYear } from './relevant-year.js'

/** @import { CalendarDate } from '#common/helpers/date-formatter.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

/** Open: a client treats any status but `open` as closed (ADR 0064). */
export const PRN_ISSUING_WINDOW_STATUS = Object.freeze(
  /** @type {const} */ ({ OPEN: 'open', CLOSED: 'closed' })
)

/** @typedef {(typeof PRN_ISSUING_WINDOW_STATUS)[keyof typeof PRN_ISSUING_WINDOW_STATUS]} PrnIssuingWindowStatus */

/** Open: more reasons may close a window later. */
export const PRN_ISSUING_WINDOW_CLOSED_REASON = Object.freeze(
  /** @type {const} */ ({ DEADLINE_PASSED: 'deadlinePassed' })
)

/** @typedef {(typeof PRN_ISSUING_WINDOW_CLOSED_REASON)[keyof typeof PRN_ISSUING_WINDOW_CLOSED_REASON]} PrnIssuingWindowClosedReason */

/**
 * The last day of the window, inclusive.
 *
 * @typedef {{ to: CalendarDate }} PrnIssuingPeriod
 */

/**
 * @typedef {{
 *   status: typeof PRN_ISSUING_WINDOW_STATUS.OPEN,
 *   period: PrnIssuingPeriod
 * }} OpenPrnIssuingWindow
 */

/**
 * @typedef {{
 *   status: typeof PRN_ISSUING_WINDOW_STATUS.CLOSED,
 *   reason: typeof PRN_ISSUING_WINDOW_CLOSED_REASON.DEADLINE_PASSED,
 *   period: PrnIssuingPeriod
 * }} ClosedPrnIssuingWindow
 */

/** @typedef {OpenPrnIssuingWindow | ClosedPrnIssuingWindow} PrnIssuingWindow */

/**
 * Whether the year is still open for raising PRNs and PERNs at `requestedAt`.
 * Reads the date rule the closed-year refusals read, so the two always agree.
 * A suspended accreditation's window stays open: it can still raise drafts,
 * and its issuing is refused separately.
 *
 * @param {Year} accreditationYear
 * @param {Date} requestedAt
 * @returns {PrnIssuingWindow}
 */
export const prnIssuingWindow = (accreditationYear, requestedAt) => {
  const period = { to: lastDayOfRelevantYear(accreditationYear) }
  return isRelevantYearOpen(accreditationYear, requestedAt)
    ? { status: PRN_ISSUING_WINDOW_STATUS.OPEN, period }
    : {
        status: PRN_ISSUING_WINDOW_STATUS.CLOSED,
        reason: PRN_ISSUING_WINDOW_CLOSED_REASON.DEADLINE_PASSED,
        period
      }
}
