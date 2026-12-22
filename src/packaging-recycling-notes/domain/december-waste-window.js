import { StatusCodes } from 'http-status-codes'

import { calendarDate } from '#common/helpers/date-formatter.js'
import { formatLocalDateTime } from '#common/helpers/dates/local-datetime.js'
import { UK_TIME_ZONE } from '#common/helpers/dates/uk-time-zone.js'
import { jsonApiFailure } from '#common/helpers/json-api-failure.js'
import { withCdpLogFields } from '#common/helpers/logging/cdp-boom.js'
import { LOGGING_EVENT_ACTIONS } from '#common/enums/index.js'
import {
  isBeforeEndOfRelevantYear,
  lastDayOfRelevantYear
} from '#packaging-recycling-notes/domain/relevant-year.js'

/** @import { CalendarDate } from '#common/helpers/date-formatter.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { AccreditationNumber } from '#domain/organisations/numbers.js' */

/**
 * The day the December Waste declaration window opens each year, as `MM-DD`,
 * from midnight UK time. `MM-DDT00:00` is read as the same day until every
 * environment's override drops the time.
 *
 * @typedef {{ windowStart: string }} DecemberWasteWindow
 */

/** Open: a client treats any status but `open` as closed (ADR 0064). */
export const DECEMBER_WASTE_DECLARATION_WINDOW_STATUS = Object.freeze(
  /** @type {const} */ ({ OPEN: 'open', CLOSED: 'closed' })
)

/** @typedef {(typeof DECEMBER_WASTE_DECLARATION_WINDOW_STATUS)[keyof typeof DECEMBER_WASTE_DECLARATION_WINDOW_STATUS]} DecemberWasteDeclarationWindowStatus */

/** Open: more reasons may close a window later. */
export const DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON = Object.freeze(
  /** @type {const} */ ({
    NOT_STARTED: 'notStarted',
    DEADLINE_PASSED: 'deadlinePassed'
  })
)

/** @typedef {(typeof DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON)[keyof typeof DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON]} DecemberWasteDeclarationWindowClosedReason */

/**
 * The first and last days of the window, inclusive.
 *
 * @typedef {{ from: CalendarDate, to: CalendarDate }} DecemberWasteDeclarationPeriod
 */

/**
 * @typedef {{
 *   status: typeof DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.OPEN,
 *   period: DecemberWasteDeclarationPeriod
 * }} OpenDecemberWasteDeclarationWindow
 */

/**
 * @typedef {{
 *   status: typeof DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.CLOSED,
 *   reason: DecemberWasteDeclarationWindowClosedReason,
 *   period: DecemberWasteDeclarationPeriod
 * }} ClosedDecemberWasteDeclarationWindow
 */

/** @typedef {OpenDecemberWasteDeclarationWindow | ClosedDecemberWasteDeclarationWindow} DecemberWasteDeclarationWindow */

/** @typedef {Omit<ClosedDecemberWasteDeclarationWindow, 'status'>} DecemberWasteDeclarationsClosedMeta */

/**
 * The December Waste declaration window (PAE-1913): a reprocessor on output
 * may mark a PRN as December Waste from `windowStart` of the accreditation's
 * relevant year through 31 January the year after - the same relevant-year
 * deadline `relevant-year.js` already states for cancellation, so the upper
 * bound is composed from there rather than restated. Only the start is
 * configurable (a lower-environment override); the end is never anything
 * other than the relevant-year boundary.
 *
 * The start is resolved in UK local time (Europe/London), because unlike
 * `relevant-year.js`'s fixed 31 January boundary (always GMT by coincidence)
 * a configured start can fall in any month, including one inside British
 * Summer Time.
 */

/**
 * @param {Year} relevantYear
 * @param {DecemberWasteWindow} decemberWaste
 * @returns {CalendarDate}
 */
const firstDayOfDecemberWasteWindow = (relevantYear, { windowStart }) =>
  calendarDate(`${relevantYear}-${windowStart}`)

/**
 * @param {Year} relevantYear
 * @param {Date} requestedAt
 * @param {DecemberWasteWindow} decemberWaste
 * @returns {DecemberWasteDeclarationWindow}
 */
export const decemberWasteDeclarationWindow = (
  relevantYear,
  requestedAt,
  decemberWaste
) => {
  const period = {
    from: firstDayOfDecemberWasteWindow(relevantYear, decemberWaste),
    to: lastDayOfRelevantYear(relevantYear)
  }
  if (!isBeforeEndOfRelevantYear(relevantYear, requestedAt)) {
    return {
      status: DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.CLOSED,
      reason: DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON.DEADLINE_PASSED,
      period
    }
  }
  // Both sides are zero-padded `YYYY-MM-DDTHH:mm`, so they sort as strings.
  if (formatLocalDateTime(requestedAt, UK_TIME_ZONE) < `${period.from}T00:00`) {
    return {
      status: DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.CLOSED,
      reason: DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON.NOT_STARTED,
      period
    }
  }
  return { status: DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.OPEN, period }
}

/**
 * Whether `now` falls within the December Waste declaration window for an
 * accreditation of `relevantYear`.
 *
 * @param {Year} relevantYear
 * @param {Date} now
 * @param {DecemberWasteWindow} decemberWaste
 * @returns {boolean}
 */
export const isWithinDecemberWasteWindow = (relevantYear, now, decemberWaste) =>
  decemberWasteDeclarationWindow(relevantYear, now, decemberWaste).status ===
  DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.OPEN

const DECEMBER_WASTE_DECLARATIONS_CLOSED = 'december-waste-declarations-closed'

/**
 * Asserts the December Waste declaration window is open at PRN creation. No-ops
 * unless `isDecemberWaste` is actually set, so the common path is untouched.
 *
 * The window gates every declarer alike (PAE-1922): the disclosure duty is
 * uniform across accreditation types (paras 24(4)/27(3)), so an exporter or
 * input reprocessor may declare December inside the window just as an output
 * reprocessor may. Which accreditation accrues a December balance governs pool
 * routing (`pool`, see `resolve-pool.js`), not whether the declaration is
 * permitted - so the type predicate no longer gates here.
 *
 * @param {Object} params
 * @param {{ accreditationNumber: AccreditationNumber, accreditationYear: Year }} params.accreditation
 * @param {boolean} params.isDecemberWaste
 * @param {Date} params.now
 * @param {DecemberWasteWindow} params.decemberWaste
 */
export const assertDecemberWasteDeclarable = ({
  accreditation,
  isDecemberWaste,
  now,
  decemberWaste
}) => {
  if (!isDecemberWaste) {
    return
  }

  const window = decemberWasteDeclarationWindow(
    accreditation.accreditationYear,
    now,
    decemberWaste
  )
  if (window.status === DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.OPEN) {
    return
  }

  /** @type {DecemberWasteDeclarationsClosedMeta} */
  const meta = { reason: window.reason, period: window.period }
  throw withCdpLogFields(
    jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: DECEMBER_WASTE_DECLARATIONS_CLOSED,
        title: 'December waste can only be declared within its window',
        meta
      }
    ]),
    DECEMBER_WASTE_DECLARATIONS_CLOSED,
    {
      event: {
        action: LOGGING_EVENT_ACTIONS.REQUEST_FAILURE,
        reason: `accreditationNumber=${accreditation.accreditationNumber} rejected=${DECEMBER_WASTE_DECLARATIONS_CLOSED}`
      }
    }
  )
}
