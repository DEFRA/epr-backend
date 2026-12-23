import { StatusCodes } from 'http-status-codes'

import { LOGGING_EVENT_ACTIONS } from '#common/enums/index.js'
import { jsonApiFailure } from '#common/helpers/json-api-failure.js'
import { withCdpLogFields } from '#common/helpers/logging/cdp-boom.js'
import { PRN_ACTOR, PRN_STATUS } from './model.js'
import {
  RelevantYearWindowExpiredError,
  isBeforeEndOfRelevantYear,
  lastDayOfRelevantYear,
  relevantYearWindowRefusal
} from './relevant-year.js'

/** @import { CalendarDate } from '#common/helpers/date-formatter.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { PrnActor, PrnStatus } from './model.js' */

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

/** @typedef {Omit<ClosedPrnIssuingWindow, 'status'>} PrnIssuingWindowClosedMeta */

/**
 * Prior statuses a PRN/PERN can be admin-cancelled from: `accepted`, and
 * `awaiting_acceptance` for a note stuck awaiting the recipient's response.
 *
 * The single source of truth for admin-cancellable statuses, so the issuing
 * window rule and a caller's own cancellability guard can never drift apart.
 *
 * @type {Set<PrnStatus>}
 */
export const ADMIN_CANCELLABLE_PREVIOUS_STATUSES = new Set([
  PRN_STATUS.ACCEPTED,
  PRN_STATUS.AWAITING_ACCEPTANCE
])

/**
 * The producer must still be able to accept or reject, through RPD, a note
 * issued before the window closed.
 *
 * @type {Set<PrnActor>}
 */
const WRITES_AFTER_THE_YEAR_CLOSES = new Set([PRN_ACTOR.PRODUCER])

/**
 * @param {Year} accreditationYear
 * @param {Date} now
 */
export const isIssuingWindowOpen = (accreditationYear, now) =>
  isBeforeEndOfRelevantYear(accreditationYear, now)

/**
 * The refusal of a write once the issuing window has closed, at the end of 31
 * January after the year, or `undefined` when the write is allowed.
 *
 * @param {{ accreditationYear: Year, actor: PrnActor, now: Date }} write
 */
export const issuingWindowRefusal = ({ accreditationYear, actor, now }) =>
  WRITES_AFTER_THE_YEAR_CLOSES.has(actor)
    ? undefined
    : relevantYearWindowRefusal(accreditationYear, now)

/**
 * A suspended accreditation's window stays open: it can still raise drafts,
 * and its issuing is refused separately.
 *
 * @param {Year} accreditationYear
 * @param {Date} requestedAt
 * @returns {PrnIssuingWindow}
 */
export const prnIssuingWindow = (accreditationYear, requestedAt) => {
  const period = { to: lastDayOfRelevantYear(accreditationYear) }
  return isIssuingWindowOpen(accreditationYear, requestedAt)
    ? { status: PRN_ISSUING_WINDOW_STATUS.OPEN, period }
    : {
        status: PRN_ISSUING_WINDOW_STATUS.CLOSED,
        reason: PRN_ISSUING_WINDOW_CLOSED_REASON.DEADLINE_PASSED,
        period
      }
}

/**
 * Whether an admin could cancel a note in this status right now.
 * @param {PrnStatus} status
 * @param {Year} accreditationYear
 * @param {Date} now
 */
export const isRegulatorCancellable = (status, accreditationYear, now) =>
  ADMIN_CANCELLABLE_PREVIOUS_STATUSES.has(status) &&
  isIssuingWindowOpen(accreditationYear, now)

const RELEVANT_YEAR_CLOSED = 'relevant-year-closed'

/**
 * @param {RelevantYearWindowExpiredError} refusal
 * @param {string} [reference] - what was refused, for the log line
 */
export const issuingWindowClosedFailure = (
  refusal,
  reference = `relevantYear=${refusal.relevantYear}`
) => {
  /** @type {PrnIssuingWindowClosedMeta} */
  const meta = {
    reason: PRN_ISSUING_WINDOW_CLOSED_REASON.DEADLINE_PASSED,
    period: { to: lastDayOfRelevantYear(refusal.relevantYear) }
  }
  return withCdpLogFields(
    jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: RELEVANT_YEAR_CLOSED,
        title: 'PRN issuing for this year has closed',
        meta
      }
    ]),
    RELEVANT_YEAR_CLOSED,
    {
      event: {
        action: LOGGING_EVENT_ACTIONS.REQUEST_FAILURE,
        reason: `${reference} rejected=${RELEVANT_YEAR_CLOSED}`
      }
    }
  )
}

/**
 * The 409 for a write refused because the issuing window has closed, or
 * `undefined` for any other error.
 * @param {unknown} error
 * @param {string} [reference] - what was refused, for the log line
 */
export const issuingWindowClosedFailureFor = (error, reference) =>
  error instanceof RelevantYearWindowExpiredError
    ? issuingWindowClosedFailure(error, reference)
    : undefined
