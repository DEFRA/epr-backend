import { formatDateISO } from '#common/helpers/date-formatter.js'
import { nextYear } from '#common/helpers/dates/year.js'

/** @import { CalendarDate } from '#common/helpers/date-formatter.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

/**
 * "Relevant year" is the Producer Responsibility Obligations (Packaging and
 * Packaging Waste) Regulations 2024's term for the annual period a PRN/PERN,
 * accreditation or compliance obligation relates to (reg 41(2)): several
 * rules key off "31 January in the year immediately following the relevant
 * year" — the PRN cancellation deadline (PAE-1823) is one instance, not the
 * only one, so this module holds the general year-boundary arithmetic rather
 * than anything cancellation-specific.
 *
 * Evaluated in UTC. There is no date library in this codebase, and every
 * existing date helper (`#common/helpers/date-formatter.js`) is UTC-pinned.
 * 31 January is in GMT every year (BST does not start until late March), so
 * UTC and Europe/London name the same instant for this specific boundary.
 */

/**
 * Thrown once a relevant year's window has closed.
 */
export class RelevantYearWindowExpiredError extends Error {
  /**
   * @param {Year} relevantYear
   */
  constructor(relevantYear) {
    const deadlineYear = nextYear(relevantYear)
    super(
      `The deadline for a ${relevantYear} relevant year was 23:30 on 31 January ${deadlineYear}.`
    )
    this.relevantYear = relevantYear
  }
}

// Month index 0 = January.
const JANUARY = 0
const LAST_DAY_OF_JANUARY = 31
const CLOSING_HOUR = 23
const CLOSING_MINUTE = 30

/**
 * The first instant writes are refused: 23:30 on 31 January after
 * `relevantYear`, when RPD last fetches the year's PRNs (PAE-2403).
 *
 * @param {Year} relevantYear
 * @returns {Date}
 */
function relevantYearClosesAt(relevantYear) {
  if (!Number.isFinite(relevantYear)) {
    throw new TypeError(
      `Cannot compute when a relevant year closes: relevantYear must be a finite number, got ${relevantYear}`
    )
  }
  return new Date(
    Date.UTC(
      nextYear(relevantYear),
      JANUARY,
      LAST_DAY_OF_JANUARY,
      CLOSING_HOUR,
      CLOSING_MINUTE
    )
  )
}

/**
 * `to` is the last day, inclusive. `closesAt` is the first instant refused, as
 * an ISO timestamp.
 *
 * @typedef {{ to: CalendarDate, closesAt: string }} RelevantYearClosing
 */

/**
 * @param {Year} relevantYear
 * @returns {RelevantYearClosing}
 */
export const closingOfRelevantYear = (relevantYear) => ({
  to: formatDateISO(nextYear(relevantYear), JANUARY, LAST_DAY_OF_JANUARY),
  closesAt: relevantYearClosesAt(relevantYear).toISOString()
})

/**
 * @param {Year} relevantYear
 * @param {Date} now
 * @returns {boolean}
 */
export function isBeforeRelevantYearCloses(relevantYear, now) {
  return now.getTime() < relevantYearClosesAt(relevantYear).getTime()
}

/**
 * The refusal once `relevantYear` has closed, or `undefined` while it is still
 * open. Reads the window through the predicate above so the
 * deadline is stated once.
 *
 * @param {Year} relevantYear
 * @param {Date} now
 * @returns {RelevantYearWindowExpiredError | undefined}
 */
export function relevantYearWindowRefusal(relevantYear, now) {
  return isBeforeRelevantYearCloses(relevantYear, now)
    ? undefined
    : new RelevantYearWindowExpiredError(relevantYear)
}
