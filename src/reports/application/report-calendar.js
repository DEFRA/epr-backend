import { calendarDate } from '#common/helpers/date-formatter.js'
import { REGISTRATION_STATUS } from '#domain/organisations/model.js'
import {
  HELD_ACCREDITATION_STATUSES,
  registrationStatusWindows,
  firstApprovedAt,
  accreditationForYear
} from '#organisation-read-model/index.js'
import { buildAllSubmissionPeriods } from '#reports/domain/build-all-submission-periods.js'
import { buildCalendarPeriods } from '#reports/domain/build-calendar-periods.js'
import {
  CADENCE,
  CADENCE_BY_KIND,
  KIND_BY_CADENCE
} from '#reports/domain/cadence.js'
import {
  generatePeriodsInRange,
  hasEnded
} from '#reports/domain/generate-reporting-periods.js'
import { mergeReportingPeriods } from '#reports/domain/merge-reporting-periods.js'
import { toPerson } from '#reports/domain/person.js'
import { periodBounds } from '#reports/domain/reporting-period.js'
import { REPORT_STATUS } from '#reports/domain/report-status.js'
import { config } from '#root/config.js'

/**
 * @import { CalendarDate } from '#common/helpers/date-formatter.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { Registration } from '#organisation-read-model/index.js'
 * @import { Cadence, ReportKind } from '#reports/domain/cadence.js'
 * @import { CalendarDateRange } from '#organisation-read-model/index.js'
 * @import { GeneratedPeriod } from '#reports/domain/generate-reporting-periods.js'
 * @import { MergedPeriod } from '#reports/domain/merge-reporting-periods.js'
 * @import { Person } from '#reports/domain/person.js'
 * @import { PeriodicReport, ReportStatus, ReportSummary } from '#reports/repository/port.js'
 * @import { AccreditationNumber } from '#domain/organisations/numbers.js'
 */

/**
 * @typedef {{
 *   status: ReportStatus,
 *   submissionNumber: number,
 *   submittedAt?: string,
 *   submittedBy?: Person
 * }} CalendarReport
 */

/**
 * A report keeps its last submission after it is unsubmitted, so only a
 * report submitted now serves one.
 * @param {ReportSummary} report
 * @returns {CalendarReport}
 */
const toCalendarReport = ({
  status,
  submissionNumber,
  submittedAt,
  submittedBy
}) => ({
  status,
  submissionNumber,
  ...(status === REPORT_STATUS.SUBMITTED &&
    submittedAt &&
    submittedBy && { submittedAt, submittedBy: toPerson(submittedBy) })
})

/**
 * @param {GeneratedPeriod[]} parts - one period's parts, oldest first
 * @returns {GeneratedPeriod}
 */
const fromFirstToLast = (parts) => {
  const [first] = parts
  const [last] = parts.slice(-1)
  return { ...first, endDate: last.endDate }
}

/**
 * Reports are kept one per period, so a period that more than one window
 * touches becomes one period, from the earliest start to the latest end.
 *
 * @param {GeneratedPeriod[]} periods - oldest first
 * @returns {GeneratedPeriod[]}
 */
const onePerPeriod = (periods) => {
  const partsByPeriod = Map.groupBy(periods, ({ period }) => period)
  return [...partsByPeriod.values()].map(fromFirstToLast)
}

/**
 * The reporting obligations a year has, by status. With mid-year status
 * transition on, each kind covers the days that status applied, so a period can
 * be part of a quarter or month. Otherwise a cancelled registration has none,
 * and only the current status's kind has them, in whole periods, as reports are
 * made today.
 *
 * @param {Registration} registration
 * @param {Year} year
 * @returns {{ registeredOnly: CalendarDateRange[], accredited: CalendarDateRange[], wholePeriods: boolean }}
 */
const reportingWindowsFor = (registration, year) => {
  const windows = reportStatusWindows(registration, year)
  if (config.get('featureFlags.midYearStatusTransition')) {
    return { ...windows, wholePeriods: false }
  }
  if (registration.status.current === REGISTRATION_STATUS.CANCELLED) {
    return { registeredOnly: [], accredited: [], wholePeriods: true }
  }
  const status = accreditationForYear(registration, year)?.status.current
  return status !== undefined && HELD_ACCREDITATION_STATUSES.has(status)
    ? { registeredOnly: [], accredited: windows.accredited, wholePeriods: true }
    : {
        registeredOnly: windows.registeredOnly,
        accredited: [],
        wholePeriods: true
      }
}

/**
 * Whether the accredited report routes serve a month: they need the year's
 * accreditation, and refuse a month ending before it took effect (its
 * validFrom).
 *
 * @param {Registration} registration
 * @param {Year} year
 * @returns {(period: MergedPeriod) => boolean}
 */
const servesAccreditedReport = (registration, year) => {
  const from = accreditedFrom(registration, year)
  return ({ period }) =>
    from !== undefined &&
    periodBounds(CADENCE.monthly, year, period).endDate.localeCompare(from) >= 0
}

/**
 * The day the year's accreditation took effect: its validFrom, which
 * `toAccreditationStatusTimeline` dates its first approval at.
 *
 * @param {Registration} registration
 * @param {Year} year
 * @returns {CalendarDate | undefined}
 */
export const accreditedFrom = (registration, year) => {
  const approvedAt = firstApprovedAt(
    accreditationForYear(registration, year)?.status.timeline ?? []
  )
  return approvedAt === undefined ? undefined : calendarDate(approvedAt)
}

/**
 * The registration's status windows for the year, as reports owe them: an
 * accredited window from an approval before the accreditation's last
 * re-creation is not owed, so reports start the accreditation at its
 * validFrom. Such a window ends before the re-creation, so each window lies
 * wholly before validFrom or starts on or after it.
 *
 * @param {Registration} registration
 * @param {Year} year
 * @returns {{ registeredOnly: CalendarDateRange[], accredited: CalendarDateRange[] }}
 */
const reportStatusWindows = (registration, year) => {
  const windows = registrationStatusWindows(registration, year)
  const from = accreditedFrom(registration, year)
  return {
    ...windows,
    accredited:
      from === undefined
        ? []
        : windows.accredited.filter(({ to }) => to.localeCompare(from) >= 0)
  }
}

/**
 * The ended periods the reporting windows require a report for.
 *
 * @param {Cadence} cadence
 * @param {CalendarDateRange[]} reportingWindows
 * @param {{ now: Date, wholePeriods: boolean }} options
 * @returns {GeneratedPeriod[]}
 */
const endedPeriodsIn = (cadence, reportingWindows, { now, wholePeriods }) =>
  onePerPeriod(
    reportingWindows.flatMap(({ from, to }) =>
      generatePeriodsInRange(cadence, from, to)
    )
  )
    .map((period) =>
      wholePeriods
        ? { ...period, ...periodBounds(cadence, period.year, period.period) }
        : period
    )
    .filter((period) => hasEnded(period, now))

/**
 * @param {Cadence} cadence
 * @param {CalendarDateRange[]} reportingWindows
 * @param {PeriodicReport | null} storedReport
 * @param {{ now: Date, wholePeriods: boolean, served: (period: MergedPeriod) => boolean }} options
 * @returns {MergedPeriod[]}
 */
const mergedPeriods = (
  cadence,
  reportingWindows,
  storedReport,
  { now, wholePeriods, served }
) => {
  const periods = endedPeriodsIn(cadence, reportingWindows, {
    now,
    wholePeriods
  })
  const listed = new Set(periods.map(({ period }) => period))
  return mergeReportingPeriods(periods, storedReport, cadence).filter(
    (period) => listed.has(period.period) || served(period)
  )
}

/**
 * @typedef {{ cadence: Cadence, periods: MergedPeriod[] }} KindPeriods
 */

/**
 * @param {ReportKind} kind
 * @param {Record<ReportKind, CalendarDateRange[]>} windows
 * @param {PeriodicReport | null} storedReport
 * @param {{ now: Date, wholePeriods: boolean, served: (period: MergedPeriod) => boolean }} options
 * @returns {KindPeriods}
 */
const kindPeriods = (kind, windows, storedReport, options) => {
  const cadence = CADENCE_BY_KIND[kind]
  return {
    cadence,
    periods: mergedPeriods(cadence, windows[kind], storedReport, options)
  }
}

/**
 * A registration's ended reporting periods in a year, merged with its stored
 * report for that year, by kind, each with its cadence. A stored report outside
 * its kind's periods is listed unless the report routes refuse it.
 *
 * @param {{
 *   registration: Registration,
 *   storedReport: PeriodicReport | null,
 *   year: Year,
 *   now?: Date
 * }} params
 * @returns {{
 *   registeredOnly: KindPeriods,
 *   accredited: KindPeriods,
 *   accreditationNumber?: AccreditationNumber
 * }}
 */
export const reportingPeriodsByKind = ({
  registration,
  storedReport,
  year,
  now = new Date()
}) => {
  const { wholePeriods, ...windows } = reportingWindowsFor(registration, year)
  const accreditation = accreditationForYear(registration, year)
  const options = { now, wholePeriods }

  return {
    registeredOnly: kindPeriods('registeredOnly', windows, storedReport, {
      ...options,
      served: () => true
    }),
    accredited: kindPeriods('accredited', windows, storedReport, {
      ...options,
      served: servesAccreditedReport(registration, year)
    }),
    accreditationNumber: accreditation?.accreditationNumber
  }
}

/**
 * The ended periods of the cadence's kind the registration owes a report for in
 * the year: those touching a day it held that status. Unlike the calendar, it
 * keeps both kinds' windows with mid-year status transition off, so a
 * registered-only quarter before a mid-year accreditation stays reportable; the
 * flag decides only whether a period ends with its window or as a whole period,
 * as the calendar does.
 *
 * @param {{
 *   registration: Registration,
 *   year: Year,
 *   cadence: Cadence,
 *   now?: Date
 * }} params
 * @returns {GeneratedPeriod[]}
 */
export const requiredReportingPeriods = ({
  registration,
  year,
  cadence,
  now = new Date()
}) => {
  const windows = reportStatusWindows(registration, year)
  return endedPeriodsIn(cadence, windows[KIND_BY_CADENCE[cadence]], {
    now,
    wholePeriods: !config.get('featureFlags.midYearStatusTransition')
  })
}

/**
 * A registration's reporting obligations in a year, registered-only (quarterly)
 * and accredited (monthly) separately. A kind appears when it has a period to
 * list, and accredited only for an accreditation the read model holds.
 *
 * @param {{
 *   registration: Registration,
 *   storedReport: PeriodicReport | null,
 *   year: Year,
 *   allSubmissions?: boolean,
 *   now?: Date
 * }} params
 */
export const yearCalendar = ({
  registration,
  storedReport,
  year,
  allSubmissions = false,
  now = new Date()
}) => {
  const byKind = reportingPeriodsByKind({
    registration,
    storedReport,
    year,
    now
  })
  const buildPeriods = allSubmissions
    ? buildAllSubmissionPeriods
    : buildCalendarPeriods

  /**
   * @param {KindPeriods} kind
   */
  const calendarPeriods = ({ cadence, periods }) =>
    buildPeriods(periods, now).map(({ report, ...period }) => ({
      ...period,
      cadence,
      ...(report && { report: toCalendarReport(report) })
    }))

  const registeredOnly = calendarPeriods(byKind.registeredOnly)
  const accredited = byKind.accreditationNumber
    ? calendarPeriods(byKind.accredited)
    : []

  return {
    year,
    ...(registeredOnly.length > 0 && {
      registeredOnly: { reportingPeriods: registeredOnly }
    }),
    ...(accredited.length > 0 && {
      accredited: {
        accreditationNumber: byKind.accreditationNumber,
        reportingPeriods: accredited
      }
    })
  }
}
