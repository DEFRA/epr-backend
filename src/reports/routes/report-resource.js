import Joi from 'joi'

import { yearSchema } from '#common/validation/year-schema.js'
import { toPerson } from '#reports/domain/person.js'
import { REPORT_STATUS } from '#reports/domain/report-status.js'
import {
  cadenceSchema,
  exportActivitySchema,
  periodSchema,
  prnSchema,
  recyclingActivitySchema,
  wasteSentSchema
} from '#reports/repository/schema.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { Person } from '#reports/domain/person.js'
 * @import { AggregatedReportDetail } from '#reports/domain/aggregation/aggregate-report-detail.js'
 * @import { Issue } from '#reports/application/report-mandatory/assert-report-data-complete.js'
 * @import { ExportActivity, PrnData, RecyclingActivity, Report, ReportResubmissionRequired, ReportSource, ReportStale, ReportStatus as StoredStatus, ReportStatusObject, ReportSubmittedSlot, WasteSent } from '#reports/repository/port.js'
 */

/**
 * @typedef {{ total: number, issues: Issue[] }} IncompleteSummaryLogRows
 *
 * @typedef {Report & { canRequestResubmission: boolean }} StoredReportBody
 *
 * @typedef {AggregatedReportDetail & {
 *   prn: { issuedTonnage: number } | null,
 *   canRequestResubmission: boolean,
 *   incompleteSummaryLogRows?: IncompleteSummaryLogRows
 * }} PreviewBody
 *
 * @typedef {Omit<RecyclingActivity, 'tonnageRecycled' | 'tonnageNotRecycled'>
 *   & Partial<Pick<RecyclingActivity, 'tonnageRecycled' | 'tonnageNotRecycled'>>} ServedRecyclingActivity
 *
 * @typedef {{
 *   year: Year,
 *   cadence: string,
 *   period: number,
 *   submissionNumber: number,
 *   startDate: string,
 *   endDate: string,
 *   canRequestResubmission: boolean,
 *   recyclingActivity?: ServedRecyclingActivity,
 *   exportActivity?: ExportActivity,
 *   wasteSent?: WasteSent,
 *   prn?: PrnData,
 *   source?: { summaryLogId: string, lastUploadedAt: string | null },
 *   detail?: Record<string, unknown>
 * }} ReportResourceBase
 *
 * @typedef {ReportResourceBase & {
 *   dueDate?: string,
 *   status: StoredStatus,
 *   createdAt: string,
 *   createdBy: Person,
 *   submittedAt?: string,
 *   submittedBy?: Person,
 *   version: number,
 *   supportingInformation?: string,
 *   stale?: { summaryLogChanged?: { uploadedAt: string }, prnCancelled?: { occurredAt: string } },
 *   resubmissionRequired?: { closedPeriodRestated?: { uploadedAt: string }, operatorRequested?: { requestedAt: string, requestedBy: Person } }
 * }} StoredReportResource
 *
 * @typedef {ReportResourceBase & {
 *   status: typeof PREVIEW_STATUS,
 *   incompleteSummaryLogRows?: IncompleteSummaryLogRows
 * }} PreviewReportResource
 *
 * @typedef {StoredReportResource | PreviewReportResource} ReportResource
 */

/** Status of a report that has not been created yet. Never stored. */
export const PREVIEW_STATUS = /** @type {const} */ ('not_started')

/**
 * @param {ReportStatusObject} status
 */
const submission = (status) => {
  if (status.currentStatus !== REPORT_STATUS.SUBMITTED) {
    return {}
  }
  const { at, by } = /** @type {ReportSubmittedSlot} */ (status.submitted)
  return { submittedAt: at, submittedBy: toPerson(by) }
}

/**
 * @param {ReportSource | undefined} source
 */
const submittedSource = (source) =>
  source?.summaryLogId
    ? {
        source: {
          summaryLogId: source.summaryLogId,
          lastUploadedAt: source.lastUploadedAt
        }
      }
    : {}

/**
 * @param {ReportStale} stale
 */
const toStale = ({ summaryLogChanged, prnCancelled }) => ({
  ...(summaryLogChanged && {
    summaryLogChanged: { uploadedAt: summaryLogChanged.uploadedAt }
  }),
  ...(prnCancelled && { prnCancelled: { occurredAt: prnCancelled.occurredAt } })
})

/**
 * @param {ReportResubmissionRequired} resubmissionRequired
 */
const toResubmissionRequired = ({
  closedPeriodRestated,
  operatorRequested
}) => ({
  ...(closedPeriodRestated && {
    closedPeriodRestated: { uploadedAt: closedPeriodRestated.uploadedAt }
  }),
  ...(operatorRequested && {
    operatorRequested: {
      requestedAt: operatorRequested.requestedAt,
      requestedBy: toPerson(operatorRequested.requestedBy)
    }
  })
})

/**
 * @param {StoredReportBody} report
 * @returns {StoredReportResource}
 */
const toStoredResource = (report) => ({
  year: report.year,
  cadence: report.cadence,
  period: report.period,
  submissionNumber: report.submissionNumber,
  startDate: report.startDate,
  endDate: report.endDate,
  dueDate: report.dueDate,
  status: report.status.currentStatus,
  createdAt: report.status.created.at,
  createdBy: toPerson(report.status.created.by),
  ...submission(report.status),
  version: report.version,
  canRequestResubmission: report.canRequestResubmission,
  recyclingActivity: report.recyclingActivity,
  ...(report.exportActivity && { exportActivity: report.exportActivity }),
  wasteSent: report.wasteSent,
  ...(report.prn && { prn: report.prn }),
  ...(report.supportingInformation !== undefined && {
    supportingInformation: report.supportingInformation
  }),
  ...submittedSource(report.source),
  ...(report.stale && { stale: toStale(report.stale) }),
  ...(report.resubmissionRequired && {
    resubmissionRequired: toResubmissionRequired(report.resubmissionRequired)
  })
})

/**
 * @param {PreviewBody} preview
 * @param {number} submissionNumber
 * @returns {PreviewReportResource}
 */
const toPreviewResource = (preview, submissionNumber) => ({
  year: preview.year,
  cadence: preview.cadence,
  period: preview.period,
  submissionNumber,
  startDate: preview.startDate,
  endDate: preview.endDate,
  status: PREVIEW_STATUS,
  canRequestResubmission: preview.canRequestResubmission,
  recyclingActivity: {
    suppliers: preview.recyclingActivity.suppliers,
    totalTonnageReceived: preview.recyclingActivity.totalTonnageReceived
  },
  ...(preview.exportActivity && { exportActivity: preview.exportActivity }),
  wasteSent: preview.wasteSent,
  ...(preview.prn && { prn: { issuedTonnage: preview.prn.issuedTonnage } }),
  ...submittedSource(preview.source),
  ...(preview.incompleteSummaryLogRows && {
    incompleteSummaryLogRows: preview.incompleteSummaryLogRows
  })
})

/**
 * @overload
 * @param {StoredReportBody} body
 * @param {{ submissionNumber: number }} options
 * @returns {StoredReportResource}
 */
/**
 * @overload
 * @param {PreviewBody} body
 * @param {{ submissionNumber: number }} options
 * @returns {PreviewReportResource}
 */
/**
 * @overload
 * @param {StoredReportBody | PreviewBody} body
 * @param {{ submissionNumber: number }} options
 * @returns {ReportResource}
 */
/**
 * Maps the report detail body (stored report or generated preview) to the
 * body the natural-key report routes serve.
 * @param {StoredReportBody | PreviewBody} body
 * @param {{ submissionNumber: number }} options
 * @returns {ReportResource}
 */
export function toReportResource(body, { submissionNumber }) {
  return 'diagnostics' in body
    ? toPreviewResource(body, submissionNumber)
    : toStoredResource(body)
}

/** The expansions a report read can ask for with `?expand=`. */
export const REPORT_EXPANSION = Object.freeze({ detail: 'detail' })

/**
 * The report as the service holds it, for a reader that needs all of it: only
 * the database ids are left out, as the natural-key routes never serve them.
 * @param {StoredReportBody | PreviewBody} body
 * @returns {Record<string, unknown>}
 */
export const toReportDetail = (body) => {
  const { id: _databaseId, ...detail } =
    /** @type {Record<string, unknown>} */ (body)
  return detail
}

export const personSchema = Joi.object({
  name: Joi.string(),
  position: Joi.string().required()
}).label('ReportPerson')

const sourceSchema = Joi.object({
  summaryLogId: Joi.string().required(),
  lastUploadedAt: Joi.string().isoDate().required()
})

const staleSchema = Joi.object({
  summaryLogChanged: Joi.object({
    uploadedAt: Joi.string().isoDate().required()
  }),
  prnCancelled: Joi.object({ occurredAt: Joi.string().isoDate().required() })
})

const resubmissionRequiredSchema = Joi.object({
  closedPeriodRestated: Joi.object({
    uploadedAt: Joi.string().isoDate().required()
  }),
  operatorRequested: Joi.object({
    requestedAt: Joi.string().isoDate().required(),
    requestedBy: personSchema.required()
  })
})

const incompleteSummaryLogRowsSchema = Joi.object({
  total: Joi.number().integer().required(),
  issues: Joi.array()
    .items(
      Joi.object({
        sheet: Joi.string().required(),
        rowId: Joi.string().required(),
        field: Joi.string().required()
      }).label('IncompleteSummaryLogRowIssue')
    )
    .required()
})

const periodKeys = {
  year: yearSchema().required(),
  cadence: cadenceSchema,
  period: periodSchema,
  submissionNumber: Joi.number().integer().min(1).required(),
  startDate: Joi.string().isoDate().required(),
  endDate: Joi.string().isoDate().required(),
  canRequestResubmission: Joi.boolean().required(),
  exportActivity: exportActivitySchema,
  wasteSent: wasteSentSchema,
  source: sourceSchema
}

const storedReportSchema = Joi.object({
  ...periodKeys,
  dueDate: Joi.string().isoDate().required(),
  status: Joi.string()
    .valid(...Object.values(REPORT_STATUS))
    .label('StoredReportStatus')
    .required(),
  createdAt: Joi.string().isoDate().required(),
  createdBy: personSchema.required(),
  submittedAt: Joi.string().isoDate(),
  submittedBy: personSchema,
  version: Joi.number().integer().min(1).required(),
  recyclingActivity: recyclingActivitySchema,
  prn: prnSchema.label('StoredReportPrn'),
  supportingInformation: Joi.string().allow(''),
  stale: staleSchema,
  resubmissionRequired: resubmissionRequiredSchema
}).label('StoredReport')

const previewSchema = Joi.object({
  ...periodKeys,
  status: Joi.string()
    .valid(PREVIEW_STATUS)
    .label('ReportPreviewStatus')
    .required(),
  recyclingActivity: recyclingActivitySchema
    .fork(['tonnageRecycled', 'tonnageNotRecycled'], (key) => key.forbidden())
    .label('ReportPreviewRecyclingActivity'),
  prn: prnSchema
    .fork(['totalRevenue', 'freeTonnage', 'averagePricePerTonne'], (key) =>
      key.forbidden()
    )
    .label('ReportPreviewPrn'),
  incompleteSummaryLogRows: incompleteSummaryLogRowsSchema
}).label('ReportPreview')

export const reportResourceSchema = Joi.alternatives().try(
  storedReportSchema,
  previewSchema
)

const detailSchema = Joi.object({
  id: Joi.forbidden()
}).unknown()

/** The report resource a read can expand with `detail`. */
export const expandableReportResourceSchema = Joi.alternatives().try(
  storedReportSchema
    .keys({ detail: detailSchema })
    .label('ExpandableStoredReport'),
  previewSchema.keys({ detail: detailSchema }).label('ExpandableReportPreview')
)
