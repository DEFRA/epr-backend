import {
  validateMarkActiveReportsStale,
  validateMarkActiveReportsStaleForPrnCancellation,
  validateMarkSubmittedReportsRequiringResubmission,
  validateMarkSubmittedReportRequiringResubmissionByOperator
} from './validation.js'
import {
  latestSubmissionPerPeriod,
  toFlaggedReport
} from '#root/reports/repository/helpers.js'
import {
  REPORT_STATUS,
  ACTIVE_REPORT_STATUSES
} from '#root/reports/domain/report-status.js'
import { reportFromDocument, reportsCollection } from './mongodb-collection.js'

/**
 * @import {
 *   FlaggedReport,
 *   MarkActiveReportsStaleForPrnCancellationParams,
 *   MarkActiveReportsStaleForSummaryLogParams,
 *   MarkReportStaleResult,
 *   MarkSubmittedReportRequiringResubmissionByOperatorParams,
 *   MarkSubmittedReportRequiringResubmissionResult,
 *   MarkSubmittedReportsRequiringResubmissionParams,
 *   ReportRequiringResubmission
 * } from './port.js'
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
 */

/**
 * Flags one report that `selectFilter` matches with a marker at `field` (a
 * dot-path, e.g. `stale.summaryLogChanged`) in one conditional write, and
 * returns the report as that write left it, or `null` when none matched. The
 * `$ne` guard skips a report that already carries this trigger's marker, so a
 * redelivered or concurrent trigger flags it, and audits it, only once while
 * that marker stands. `field` is always a nested path under a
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
    { returnDocument: 'after', projection: { _id: 0 } }
  )

  return doc && toFlaggedReport(doc)
}

/**
 * Flags every report that `selectFilter` matches and that carries no marker at
 * `field` yet, one conditional write at a time, and returns the reports those
 * writes flagged. Each write returns the report it flagged, so the result
 * never depends on a read that could lag behind the writes. A report this
 * flags carries a marker at `field` from then on, so no later write matches
 * it, and this returns once no unmarked report is left.
 *
 * @param {Db} db
 * @param {FlagParams} params
 * @returns {Promise<FlaggedReport[]>}
 */
const flagReportsByIdempotencyKey = async (db, params) => {
  const unmarked = {
    ...params,
    selectFilter: { ...params.selectFilter, [params.field]: { $exists: false } }
  }
  const flagged = []
  let report = await flagReport(db, unmarked)
  while (report) {
    flagged.push(report)
    report = await flagReport(db, unmarked) // NOSONAR(javascript:S9382) each write must land before the next can pick a different report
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
 * @param {MarkActiveReportsStaleForSummaryLogParams} params
 * @returns {Promise<MarkReportStaleResult[]>}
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
      'source.summaryLogId': { $ne: summaryLogId }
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
 * @param {MarkActiveReportsStaleForPrnCancellationParams} params
 * @returns {Promise<MarkReportStaleResult[]>}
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
      'status.currentStatus': { $in: [...ACTIVE_REPORT_STATUSES] }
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

  const writes = await Promise.all(
    flaggedIds.map((id) =>
      flagReport(db, {
        selectFilter: {
          id,
          'status.currentStatus': REPORT_STATUS.SUBMITTED
        },
        idempotencyKeyField: 'summaryLogId',
        idempotencyKeyValue: summaryLogId,
        field: 'resubmissionRequired.closedPeriodRestated',
        value: closedPeriodRestated
      })
    )
  )

  return writes
    .filter((report) => report !== null)
    .map((report) => ({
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
 * @param {MarkSubmittedReportRequiringResubmissionByOperatorParams} params
 * @returns {Promise<ReportRequiringResubmission | null>}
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

  return /** @type {ReportRequiringResubmission} */ (reportFromDocument(doc))
}
