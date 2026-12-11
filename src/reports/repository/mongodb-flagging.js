import {
  validateMarkActiveReportsStale,
  validateMarkActiveReportsStaleForPrnCancellation,
  validateMarkSubmittedReportsRequiringResubmission,
  validateMarkSubmittedReportRequiringResubmissionByOperator
} from './validation.js'
import { latestSubmissionPerPeriod } from '#root/reports/repository/helpers.js'
import {
  REPORT_STATUS,
  ACTIVE_REPORT_STATUSES
} from '#root/reports/domain/report-status.js'
import { reportFromDocument, reportsCollection } from './mongodb-collection.js'

/**
 * @import {
 *   MarkSubmittedReportRequiringResubmissionResult,
 *   MarkSubmittedReportsRequiringResubmissionParams
 * } from './port.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { AccreditationNumber } from '#domain/organisations/numbers.js'
 * @import { Db } from 'mongodb'
 */

/**
 * @typedef {{
 *   selectFilter: object,
 *   idempotencyKeyField: string,
 *   idempotencyKeyValue: string,
 *   field: string,
 *   value: object
 * }} FlagParams
 *
 * @typedef {{ reportId: string, accreditationNumber: AccreditationNumber | null | undefined, year: Year, cadence: string, period: number, submissionNumber: number }} FlaggedReport
 */

/**
 * Flags one report that `selectFilter` matches with a marker at `field` (a
 * dot-path, e.g. `stale.summaryLogChanged`) in one conditional write, and
 * returns the report as that write left it, or `null` when none matched. The
 * `$ne` guard makes a redelivered or concurrent trigger flag nothing twice, so
 * no report is audited twice. `field` is always a nested path under a
 * container field (`stale`, `resubmissionRequired`), so the `$set` only ever
 * touches that one named field — a sibling trigger's marker on the same
 * container is untouched.
 *
 * @param {Db} db
 * @param {FlagParams} params
 * @returns {Promise<FlaggedReport | null>}
 */
const flagReport = async (
  db,
  { selectFilter, idempotencyKeyField, idempotencyKeyValue, field, value }
) => {
  const doc = await reportsCollection(db).findOneAndUpdate(
    {
      ...selectFilter,
      [`${field}.${idempotencyKeyField}`]: { $ne: idempotencyKeyValue }
    },
    { $set: { [field]: value }, $inc: { version: 1 } },
    {
      returnDocument: 'after',
      projection: {
        _id: 0,
        id: 1,
        accreditationNumber: 1,
        year: 1,
        cadence: 1,
        period: 1,
        submissionNumber: 1
      }
    }
  )

  return (
    doc && {
      reportId: doc.id,
      accreditationNumber: doc.accreditationNumber,
      year: doc.year,
      cadence: doc.cadence,
      period: doc.period,
      submissionNumber: doc.submissionNumber
    }
  )
}

/**
 * Flags every report that `selectFilter` matches, one conditional write at a
 * time, and returns the reports those writes flagged. Each write returns the
 * report it flagged, so the result never depends on a read that could lag
 * behind the writes. `selectFilter` must stop matching a report once it
 * carries any marker at `field`, so that each report is flagged at most once
 * and this returns.
 *
 * @param {Db} db
 * @param {FlagParams} params
 * @returns {Promise<FlaggedReport[]>}
 */
const flagReportsByIdempotencyKey = async (db, params) => {
  const flagged = []
  let report = await flagReport(db, params)
  while (report) {
    flagged.push(report)
    report = await flagReport(db, params)
  }
  return flagged
}

/**
 * Bulk-marks all active reports of the summary log's year not sourced from
 * `summaryLogId` as stale. Skips reports already stale from this SL
 * (retry-safe), and reports already flagged stale by an earlier upload (first
 * trigger wins; the audit trail records every occurrence).
 *
 * @param {Db} db
 * @param {import('./port.js').MarkActiveReportsStaleForSummaryLogParams} params
 * @returns {Promise<import('./port.js').MarkReportStaleResult[]>}
 */
export const performMarkActiveReportsStaleForSummaryLog = async (
  db,
  params
) => {
  const {
    organisationNumber,
    registrationNumber,
    year,
    summaryLogId,
    uploadedAt
  } = validateMarkActiveReportsStale(params)

  const summaryLogChanged = { uploadedAt, summaryLogId }

  const flagged = await flagReportsByIdempotencyKey(db, {
    selectFilter: {
      organisationNumber,
      registrationNumber,
      year,
      'status.currentStatus': { $in: [...ACTIVE_REPORT_STATUSES] },
      'source.summaryLogId': { $ne: summaryLogId },
      'stale.summaryLogChanged': { $exists: false }
    },
    idempotencyKeyField: 'summaryLogId',
    idempotencyKeyValue: summaryLogId,
    field: 'stale.summaryLogChanged',
    value: summaryLogChanged
  })

  return flagged.map((report) => ({
    ...report,
    stale: { summaryLogChanged }
  }))
}

/**
 * Marks the active (in_progress / ready_to_submit) report for the given
 * org/reg/period as stale for a PRN cancellation. Skips it if already
 * flagged, whether by this `prnId` (retry-safe) or another one (first
 * cancellation wins; the audit trail records every occurrence).
 *
 * @param {Db} db
 * @param {import('./port.js').MarkActiveReportsStaleForPrnCancellationParams} params
 * @returns {Promise<import('./port.js').MarkReportStaleResult[]>}
 */
export const performMarkActiveReportsStaleForPrnCancellation = async (
  db,
  params
) => {
  const {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    prnId,
    occurredAt
  } = validateMarkActiveReportsStaleForPrnCancellation(params)

  const prnCancelled = { occurredAt, prnId }
  const slot = { organisationNumber, registrationNumber, year, cadence, period }

  const flagged = await flagReportsByIdempotencyKey(db, {
    selectFilter: {
      ...slot,
      'status.currentStatus': { $in: [...ACTIVE_REPORT_STATUSES] },
      'stale.prnCancelled': { $exists: false }
    },
    idempotencyKeyField: 'prnId',
    idempotencyKeyValue: prnId,
    field: 'stale.prnCancelled',
    value: prnCancelled
  })

  return flagged.map((report) => ({
    ...report,
    stale: { prnCancelled }
  }))
}

/**
 * For each given period, flags the latest submitted report as requiring
 * resubmission. Skips a period whose latest submitted report is already flagged
 * from this `summaryLogId` (retry-safe).
 *
 * @param {Db} db
 * @param {MarkSubmittedReportsRequiringResubmissionParams} params
 * @returns {Promise<MarkSubmittedReportRequiringResubmissionResult[]>}
 */
export const performMarkSubmittedReportsRequiringResubmission = async (
  db,
  { organisationNumber, registrationNumber, summaryLogId, uploadedAt, periods }
) => {
  validateMarkSubmittedReportsRequiringResubmission({
    organisationNumber,
    registrationNumber,
    summaryLogId,
    uploadedAt,
    periods
  })

  if (periods.length === 0) {
    return []
  }

  const closedPeriodRestated = { uploadedAt, summaryLogId }

  const submitted = await reportsCollection(db)
    .find(
      {
        organisationNumber,
        registrationNumber,
        'status.currentStatus': REPORT_STATUS.SUBMITTED,
        $or: periods.map(({ year, cadence, period }) => ({
          year,
          cadence,
          period
        }))
      },
      {
        projection: {
          _id: 0,
          id: 1,
          year: 1,
          cadence: 1,
          period: 1,
          submissionNumber: 1
        }
      }
    )
    .toArray()

  const flaggedIds = latestSubmissionPerPeriod(submitted).map((doc) => doc.id)

  if (flaggedIds.length === 0) {
    return []
  }

  const flagged = []
  for (const id of flaggedIds) {
    const report = await flagReport(db, {
      selectFilter: { id },
      idempotencyKeyField: 'summaryLogId',
      idempotencyKeyValue: summaryLogId,
      field: 'resubmissionRequired.closedPeriodRestated',
      value: closedPeriodRestated
    })
    if (report) {
      flagged.push(report)
    }
  }

  return flagged.map((report) => ({
    ...report,
    resubmissionRequired: { closedPeriodRestated }
  }))
}

/**
 * Flags the exact report identified by `submissionNumber` as requiring
 * resubmission at the operator's own request. Returns the report as written,
 * or `null` when nothing matched (the caller checks eligibility immediately
 * before calling this).
 *
 * @param {Db} db
 * @param {import('./port.js').MarkSubmittedReportRequiringResubmissionByOperatorParams} params
 * @returns {Promise<import('./port.js').ReportRequiringResubmission | null>}
 */
export const performMarkSubmittedReportRequiringResubmissionByOperator = async (
  db,
  params
) => {
  const {
    organisationNumber,
    registrationNumber,
    year,
    cadence,
    period,
    submissionNumber,
    requestedBy,
    requestedAt
  } = validateMarkSubmittedReportRequiringResubmissionByOperator(params)

  const operatorRequested = { requestedAt, requestedBy }

  const doc = await reportsCollection(db).findOneAndUpdate(
    {
      organisationNumber,
      registrationNumber,
      year,
      cadence,
      period,
      submissionNumber,
      'status.currentStatus': REPORT_STATUS.SUBMITTED,
      'resubmissionRequired.operatorRequested': { $exists: false }
    },
    {
      $set: { 'resubmissionRequired.operatorRequested': operatorRequested },
      $inc: { version: 1 }
    },
    { returnDocument: 'after', projection: { _id: 0 } }
  )

  if (!doc) {
    return null
  }

  return /** @type {import('./port.js').ReportRequiringResubmission} */ (
    reportFromDocument(doc)
  )
}
