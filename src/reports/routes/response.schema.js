import Joi from 'joi'

import { tonnage } from '#common/validation/tonnage-schema.js'
import { CADENCE_BY_KIND } from '#reports/domain/cadence.js'
import { PERIOD_STATUS } from '#reports/domain/period-status.js'
import { REPORT_STATUS } from '#reports/domain/report-status.js'
import {
  cadenceSchema,
  periodSchema,
  prnSchema,
  resubmissionRequiredSchema,
  staleSchema
} from '#reports/repository/schema.js'
import { personSchema } from './report-resource.js'

/**
 * @import { Cadence } from '#reports/domain/cadence.js'
 */

/** @param {Joi.Schema} schema */
const whileSubmitted = (schema) =>
  schema.when('status', {
    is: REPORT_STATUS.SUBMITTED,
    then: Joi.required(),
    otherwise: Joi.forbidden()
  })

const calendarReportSchema = Joi.object({
  status: Joi.string()
    .valid(...Object.values(REPORT_STATUS))
    .label('CalendarReportStatus')
    .required(),
  submissionNumber: Joi.number().integer().required(),
  submittedAt: whileSubmitted(Joi.string()),
  submittedBy: whileSubmitted(personSchema)
}).label('CalendarReport')

const reportingPeriodSchema = Joi.object({
  year: Joi.number().integer().required(),
  period: Joi.number().integer().required(),
  startDate: Joi.string().required(),
  endDate: Joi.string().required(),
  dueDate: Joi.string().required(),
  submissionNumber: Joi.number().integer().required(),
  periodStatus: Joi.string()
    .valid(...Object.values(PERIOD_STATUS))
    .required(),
  report: calendarReportSchema
}).label('ReportingPeriod')

/**
 * @param {Cadence} cadence
 * @param {string} name
 */
const yearCalendarPeriodSchema = (cadence, name) =>
  reportingPeriodSchema
    .keys({
      cadence: Joi.string().valid(cadence).label(`${name}Cadence`).required()
    })
    .label(name)

export const reportsYearCalendarResponseSchema = Joi.object({
  year: Joi.number().integer().required(),
  registeredOnly: Joi.object({
    reportingPeriods: Joi.array()
      .items(
        yearCalendarPeriodSchema(
          CADENCE_BY_KIND.registeredOnly,
          'RegisteredOnlyReportingPeriod'
        )
      )
      .label('RegisteredOnlyReportingPeriods')
      .required()
  }),
  accredited: Joi.object({
    accreditationNumber: Joi.string().required(),
    reportingPeriods: Joi.array()
      .items(
        yearCalendarPeriodSchema(
          CADENCE_BY_KIND.accredited,
          'AccreditedReportingPeriod'
        )
      )
      .label('AccreditedReportingPeriods')
      .required()
  })
}).label('ReportsYearCalendar')

/**
 * Response contract for the report-detail GET/POST, shared by every reports page
 * in the frontend. Validates the sections the frontend consumes - notably `prn`,
 * whose `issuedTonnage`/`freeTonnage` are whole numbers via the shared tonnage
 * schema - and tolerates backend-internal fields (id, status, diagnostics,
 * version, stale, ...) that vary between stored and computed reports.
 */
export const reportDetailResponseSchema = Joi.object({
  cadence: cadenceSchema.optional(),
  canRequestResubmission: Joi.boolean().optional(),
  details: Joi.object({
    material: Joi.string().required(),
    site: Joi.object().unknown(true).allow(null).optional()
  }).required(),
  dueDate: Joi.string().isoDate().optional(),
  endDate: Joi.string().isoDate().optional(),
  exportActivity: Joi.object({
    overseasSites: Joi.array().required(),
    totalTonnageExported: tonnage().required(),
    unapprovedOverseasSites: Joi.array().required()
  })
    .unknown(true)
    .optional(),
  // Present only on the generate branch (uncreated preview) when the report
  // data validation flag is on and mandatory data is missing (PAE-1420). Same
  // { total, issues } shape the POST create gate throws, so the frontend
  // consumes it unchanged.
  incompleteSummaryLogRows: Joi.object({
    total: Joi.number().integer().required(),
    issues: Joi.array()
      .items(
        // `.unknown(true)` keeps the field additive, matching the sibling
        // sections above: a future locator added to an issue must not fail
        // response validation and 500 a read for existing consumers.
        Joi.object({
          sheet: Joi.string().required(),
          rowId: Joi.string().required(),
          field: Joi.string().required()
        }).unknown(true)
      )
      .required()
  }).optional(),
  operatorCategory: Joi.string().optional(),
  period: periodSchema.optional(),
  prn: prnSchema.allow(null),
  recyclingActivity: Joi.object({
    suppliers: Joi.array().required(),
    totalTonnageReceived: tonnage().required()
  })
    .unknown(true)
    .required(),
  resubmissionRequired: resubmissionRequiredSchema.optional(),
  source: Joi.object({
    lastUploadedAt: Joi.string().isoDate().allow(null),
    summaryLogId: Joi.string().allow(null)
  })
    .unknown(true)
    .required(),
  stale: staleSchema.optional(),
  startDate: Joi.string().isoDate().optional(),
  wasteSent: Joi.object({
    finalDestinations: Joi.array().required(),
    tonnageSentToAnotherSite: tonnage().required(),
    tonnageSentToExporter: tonnage().required(),
    tonnageSentToReprocessor: tonnage().required()
  })
    .unknown(true)
    .required(),
  year: Joi.number().optional()
}).unknown(true)
