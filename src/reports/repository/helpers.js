import {
  REPORT_STATUS,
  REPORT_STATUS_SLOT
} from '#reports/domain/report-status.js'
import { periodKey } from '#reports/domain/period-key.js'
import { registrationKey } from '#reports/domain/registration-key.js'
import { legacyStaleKeys, normaliseStale } from '#reports/domain/stale.js'
import { logger } from '#common/helpers/logging/logger.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'
import { randomUUID } from 'node:crypto'

/** @import { Year } from '#common/helpers/dates/year.js' */

/**
 * @import {
 *   ExportActivitySummary,
 *   FlaggedReport,
 *   PeriodicReport,
 *   PrnData,
 *   RecyclingActivitySummary,
 *   RegistrationKey,
 *   Report,
 *   ReportPerPeriod,
 *   ReportResubmissionRequired,
 *   ReportStatusObject,
 *   ReportSummary,
 *   WasteSentSummary
 * } from './port.js'
 */

/**
 * The fields the periodic-report grouping needs from a report. The activity
 * payloads are optional because callers supply different subsets: the calendar
 * view omits them entirely, the estate-wide view carries the summary totals. A
 * full `Report` satisfies this too.
 *
 * Dates are `CalendarDate` because each adapter is expected to have converted
 * before calling in - this is shared machinery, not a place to reconcile any
 * one datastore's history.
 *
 * @typedef {Pick<
 *   Report,
 *   | 'cadence'
 *   | 'dueDate'
 *   | 'endDate'
 *   | 'id'
 *   | 'period'
 *   | 'startDate'
 *   | 'submissionNumber'
 *   | 'year'
 * > & {
 *   exportActivity?: ExportActivitySummary,
 *   prn?: PrnData,
 *   recyclingActivity?: RecyclingActivitySummary,
 *   resubmissionRequired?: ReportResubmissionRequired | null,
 *   status: Pick<ReportStatusObject, 'created' | 'currentStatus' | 'submitted'>,
 *   supportingInformation?: string,
 *   wasteSent?: WasteSentSummary
 * }} PeriodicReportFields
 */

/**
 * Normalises a stored report on read: drops the legacy database ids and
 * brings `stale` to the current nested shape. Logs at info when the legacy
 * flat `stale` shape is found, so the number of un-migrated documents is
 * observable — the back-compat branch in `normaliseStale` is safe to remove
 * once this stops firing (PAE-1755). Info, not warn: old documents are
 * expected, so this must not raise alerts.
 *
 * @template {{ id?: string, stale?: Record<string, unknown> }} T
 * @param {T} stored
 * @returns {T}
 */
export const mapReport = (stored) => {
  const {
    organisationId: _organisationId,
    registrationId: _registrationId,
    ...report
  } = /** @type {Record<string, any>} */ (stored)
  if (!report.stale) {
    return /** @type {T} */ (report)
  }
  const strippedKeys = legacyStaleKeys(report.stale)
  if (strippedKeys.length > 0) {
    logger.info({
      message: 'Normalised legacy stale shape on report read',
      event: {
        category: LOGGING_EVENT_CATEGORIES.DB,
        action: LOGGING_EVENT_ACTIONS.LEGACY_STALE_SHAPE_NORMALISED,
        reason: `reportId=${report.id} strippedKeys=${strippedKeys.join(',')}`
      }
    })
  }
  return /** @type {T} */ ({ ...report, stale: normaliseStale(report.stale) })
}

/**
 * Picks the latest submission (highest submissionNumber) per reporting period
 * from a flat list of report-like documents. Shared by the in-memory and
 * mongodb adapters so the "latest per period" rule lives in one place.
 *
 * Invariant: `submissionNumber` is unique per period among submitted reports
 * (each resubmission increments it), so the highest value identifies a single
 * report. Ties are not expected; if two shared a submissionNumber the tie-break
 * would fall to input order, which is not a meaningful ordering here.
 *
 * @template {{ year: Year, cadence: string, period: number, submissionNumber: number }} T
 * @param {T[]} reports
 * @returns {T[]}
 */
export const latestSubmissionPerPeriod = (reports) => [
  ...[...reports]
    .sort((a, b) => b.submissionNumber - a.submissionNumber)
    .reduce((latest, report) => {
      const key = periodKey(report)
      if (!latest.has(key)) {
        latest.set(key, report)
      }
      return latest
    }, /** @type {Map<string, T>} */ (new Map()))
    .values()
]

/**
 * The audit reference to a report that a flagging write flagged. Shared by the
 * in-memory and mongodb adapters.
 *
 * @param {Pick<Report, 'id' | 'accreditationNumber' | 'year' | 'cadence' | 'period' | 'submissionNumber'>} report
 * @returns {FlaggedReport}
 */
export const toFlaggedReport = (report) => ({
  reportId: report.id,
  accreditationNumber: report.accreditationNumber,
  year: report.year,
  cadence: report.cadence,
  period: report.period,
  submissionNumber: report.submissionNumber
})

/**
 * Groups `arr` by `keyFn`, then maps each group through `valueFn`.
 *
 * @template T, V
 * @param {T[]} arr
 * @param {(item: T) => string} keyFn
 * @param {(group: T[]) => V} valueFn
 * @returns {Record<string, V>}
 */
const groupTransform = (arr, keyFn, valueFn) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(arr, keyFn)).map(([k, v]) => [
      k,
      valueFn(/** @type {T[]} */ (v))
    ])
  )

/**
 * @param {PeriodicReportFields} doc
 * @returns {ReportSummary}
 */
const toSubmission = (doc) => ({
  id: doc.id,
  status: doc.status.currentStatus,
  submissionNumber: doc.submissionNumber,
  submittedAt: doc.status.submitted?.at ?? null,
  submittedBy: doc.status.submitted?.by ?? null,
  resubmissionRequired: doc.resubmissionRequired ?? null,
  recyclingActivity: doc.recyclingActivity
    ? {
        totalTonnageReceived: doc.recyclingActivity.totalTonnageReceived,
        tonnageRecycled: doc.recyclingActivity.tonnageRecycled,
        tonnageNotRecycled: doc.recyclingActivity.tonnageNotRecycled
      }
    : undefined,
  exportActivity: doc.exportActivity
    ? {
        totalTonnageExported: doc.exportActivity.totalTonnageExported,
        tonnageReceivedNotExported:
          doc.exportActivity.tonnageReceivedNotExported,
        tonnageRefusedAtDestination:
          doc.exportActivity.tonnageRefusedAtDestination,
        tonnageStoppedDuringExport:
          doc.exportActivity.tonnageStoppedDuringExport,
        tonnageRepatriated: doc.exportActivity.tonnageRepatriated
      }
    : undefined,
  wasteSent: doc.wasteSent
    ? {
        tonnageSentToReprocessor: doc.wasteSent.tonnageSentToReprocessor,
        tonnageSentToExporter: doc.wasteSent.tonnageSentToExporter,
        tonnageSentToAnotherSite: doc.wasteSent.tonnageSentToAnotherSite
      }
    : undefined,
  prn: doc.prn
    ? {
        issuedTonnage: doc.prn.issuedTonnage,
        freeTonnage: doc.prn.freeTonnage,
        totalRevenue: doc.prn.totalRevenue,
        averagePricePerTonne: doc.prn.averagePricePerTonne
      }
    : undefined,
  supportingInformation: doc.supportingInformation
})

/**
 * @param {PeriodicReportFields[]} periodDocs
 * @returns {ReportPerPeriod}
 */
const buildPeriodSummary = (periodDocs) => {
  const [first, ...rest] = [...periodDocs].sort(
    (a, b) => b.submissionNumber - a.submissionNumber
  )
  const { startDate, endDate, dueDate } = first
  return {
    startDate,
    endDate,
    dueDate,
    current: toSubmission(first),
    previousSubmissions: rest.map(toSubmission)
  }
}

/**
 * Groups raw report documents into the PeriodicReport nested structure.
 *
 * Sorts by submissionNumber descending so the latest submission is processed
 * first. The highest-numbered report becomes `current`; all previous submitted
 * reports are collected in `previousSubmissions`.
 *
 * @param {RegistrationKey} key
 * @param {PeriodicReportFields[]} docs
 * @returns {PeriodicReport[]}
 */
export const groupAsPeriodicReports = (
  { organisationNumber, registrationNumber },
  docs
) =>
  Object.values(Object.groupBy(docs, (doc) => doc.year))
    .filter((yearDocs) => yearDocs !== undefined)
    .map((yearDocs) => ({
      organisationNumber,
      registrationNumber,
      year: yearDocs[0].year,
      reports: groupTransform(
        yearDocs,
        (doc) => doc.cadence,
        (cadenceDocs) =>
          groupTransform(
            cadenceDocs,
            (doc) => String(doc.period),
            buildPeriodSummary
          )
      )
    }))

/**
 * Groups reports and transforms them into periodic reports.
 * @param {(PeriodicReportFields & RegistrationKey)[]} reports
 * @returns {PeriodicReport[]}
 */
export const transformToPeriodicReports = (reports) =>
  Object.values(Object.groupBy(reports, registrationKey)).flatMap((group) => {
    const [{ organisationNumber, registrationNumber }] =
      /** @type {(PeriodicReportFields & RegistrationKey)[]} */ (group)
    return groupAsPeriodicReports(
      { organisationNumber, registrationNumber },
      /** @type {PeriodicReportFields[]} */ (group)
    )
  })

/** @type {import('./port.js').Report} */
/**
 * @param {import('./port.js').CreateReportParams} validatedParams
 * @returns {import('./port.js').Report}
 */
export const prepareCreateReportParams = (validatedParams) => {
  const { changedBy, ...reportCreateParams } = validatedParams

  const providedReportParams = Object.fromEntries(
    Object.entries(reportCreateParams).filter(
      ([_, value]) => value !== undefined
    )
  )
  const now = new Date().toISOString()
  const reportId = randomUUID()

  return /** @type {import('./port.js').Report} */ ({
    id: reportId,
    version: 1,
    schemaVersion: 1,
    ...providedReportParams,
    status: {
      currentStatus: REPORT_STATUS.IN_PROGRESS,
      currentStatusAt: now,
      [REPORT_STATUS_SLOT.CREATED]: { at: now, by: changedBy },
      history: [{ status: REPORT_STATUS.IN_PROGRESS, at: now, by: changedBy }]
    }
  })
}
