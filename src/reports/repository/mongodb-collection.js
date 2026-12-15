import { calendarDate } from '#common/helpers/date-formatter.js'
import { mapReport } from '#root/reports/repository/helpers.js'

/**
 * @import { Collection, Db, WithId } from 'mongodb'
 * @import { CalendarDate } from '#common/helpers/date-formatter.js'
 * @import { Report } from './port.js'
 */

const REPORTS_COLLECTION = 'reports'

/**
 * @param {Db} db
 * @returns {Collection<Report>}
 */
export const reportsCollection = (db) =>
  /** @type {Collection<Report>} */ (db.collection(REPORTS_COLLECTION))

/**
 * Converts the calendar-date fields of a stored document to the bare dates the
 * port promises. Reports persisted before the bare-date schema fix carry a full
 * ISO datetime here (historical Joi coercion); newer ones are already bare, so
 * this is a no-op for them.
 *
 * This lives in the adapter rather than in shared code because it exists only
 * to reconcile what this collection happens to hold. The in-memory adapter
 * stores domain values and has no such history, so it must not run it.
 *
 * @template {{ startDate: string, endDate: string, dueDate: string }} T
 * @param {T} doc
 * @returns {T & { startDate: CalendarDate, endDate: CalendarDate, dueDate: CalendarDate }}
 */
export const withBareDates = (doc) => ({
  ...doc,
  startDate: calendarDate(doc.startDate),
  endDate: calendarDate(doc.endDate),
  dueDate: calendarDate(doc.dueDate)
})

/**
 * The report a stored document holds, in the shape the port promises.
 *
 * @param {WithId<Report>} doc
 * @returns {Report}
 */
export const reportFromDocument = (doc) => {
  const { _id, ...report } = doc
  return mapReport(withBareDates(report))
}
