import Joi from 'joi'

import { SUMMARY_LOG_STATUS } from '#summary-logs/domain/status.js'
import { loadsSchema } from '#summary-logs/domain/loads-schema.js'
import { LEDGER_ACCREDITATION_KIND } from '#domain/organisations/model.js'
import { loadsByReportingPeriodSchema } from '#summary-logs/domain/loads-by-period-status-schema.js'
import { affectedLaterYearRowsSchema } from '#summary-logs/domain/affected-later-year-rows-schema.js'
import { previousYearCorrectionsAfterDeadlineSchema } from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js'
import { periodRefSchema } from '#reports/index.js'
import { yearSchema } from '#common/validation/year-schema.js'

const countSchema = Joi.number().integer().min(0).required()

const validationIssueSchema = Joi.object({
  type: Joi.string().valid('error', 'warning').optional(),
  /** @deprecated Use errorCode for specific validation codes */
  code: Joi.string().required(),
  errorCode: Joi.string().required(),
  header: Joi.string().optional(),
  column: Joi.string().optional(),
  actual: Joi.any().optional(),
  expected: Joi.any().optional(),
  deadline: Joi.string().isoDate().optional(),
  previousYear: yearSchema().optional(),
  previousYearRowId: Joi.string().optional(),
  alreadyLinkedRowId: Joi.string().optional(),
  affectedReport: periodRefSchema.optional(),
  location: Joi.object({
    field: Joi.string().optional(),
    sheet: Joi.string().optional(),
    table: Joi.string().optional(),
    row: Joi.number().optional(),
    rowId: Joi.string().optional(),
    header: Joi.string().optional(),
    column: Joi.string().optional()
  }).optional()
}).label('SummaryLogValidationIssue')

const tableConcernsSchema = Joi.object({
  sheet: Joi.string().required(),
  rows: Joi.array()
    .items(
      Joi.object({
        row: Joi.number().required(),
        issues: Joi.array()
          .items(validationIssueSchema)
          .label('SummaryLogRowIssues')
          .required()
      }).label('SummaryLogRowConcerns')
    )
    .required()
}).label('SummaryLogTableConcerns')

// hapi-swagger ignores the label on the value of a pattern, so the value goes in
// an alternative, which it does name by label
const validationConcernsSchema = Joi.object().pattern(
  Joi.string(),
  Joi.alternatives(tableConcernsSchema)
)

export const summaryLogResponseSchema = Joi.object({
  status: Joi.string()
    .valid(
      SUMMARY_LOG_STATUS.PREPROCESSING,
      SUMMARY_LOG_STATUS.REJECTED,
      SUMMARY_LOG_STATUS.VALIDATING,
      SUMMARY_LOG_STATUS.INVALID,
      SUMMARY_LOG_STATUS.VALIDATED,
      SUMMARY_LOG_STATUS.SUBMITTING,
      SUMMARY_LOG_STATUS.SUBMITTED,
      SUMMARY_LOG_STATUS.SUPERSEDED,
      SUMMARY_LOG_STATUS.VALIDATION_FAILED,
      SUMMARY_LOG_STATUS.SUBMISSION_FAILED
    )
    .label('SummaryLogStatusValue')
    .required(),
  validation: Joi.object({
    failures: Joi.array().items(validationIssueSchema).required(),
    concerns: validationConcernsSchema.required(),
    counts: Joi.object({
      fatal: countSchema,
      error: countSchema,
      warning: countSchema,
      total: countSchema
    }).required()
  }).optional(),
  loads: loadsSchema.optional(),
  loadsByReportingPeriod: Joi.when('status', {
    is: Joi.valid(SUMMARY_LOG_STATUS.VALIDATED, SUMMARY_LOG_STATUS.SUBMITTED),
    then: loadsByReportingPeriodSchema.required(),
    otherwise: loadsByReportingPeriodSchema.optional()
  }),
  affectedLaterYearRows: affectedLaterYearRowsSchema.optional(),
  previousYearCorrectionsAfterDeadline:
    previousYearCorrectionsAfterDeadlineSchema.optional(),
  processingType: Joi.when('status', {
    is: SUMMARY_LOG_STATUS.VALIDATED,
    then: Joi.string().required(),
    otherwise: Joi.string().optional()
  }),
  material: Joi.string().optional(),
  accreditationNumber: Joi.string().optional(),
  year: Joi.number().integer().required(),
  ledgerAccreditation: Joi.alternatives()
    .try(
      Joi.object({
        kind: Joi.string()
          .valid(LEDGER_ACCREDITATION_KIND.ACCREDITED)
          .label('AccreditedLedgerAccreditationKind')
          .required(),
        accreditationNumber: Joi.string().required()
      }).label('AccreditedLedgerAccreditation'),
      Joi.object({
        kind: Joi.string()
          .valid(LEDGER_ACCREDITATION_KIND.REGISTERED_ONLY)
          .label('RegisteredOnlyLedgerAccreditationKind')
          .required()
      }).label('RegisteredOnlyLedgerAccreditation')
    )
    .required()
}).label('SummaryLogResponse')

/**
 * @param {string} status
 * @param {string} name
 */
const statusOnlyResponseSchema = (status, name) =>
  Joi.object({
    status: Joi.string().valid(status).label(`${name}Status`).required()
  }).label(name)

const placeholderResponseSchema = statusOnlyResponseSchema(
  SUMMARY_LOG_STATUS.PREPROCESSING,
  'SummaryLogPlaceholder'
)

export const summaryLogGetResponseSchema = Joi.alternatives().conditional(
  placeholderResponseSchema,
  { then: placeholderResponseSchema, otherwise: summaryLogResponseSchema }
)

export const summaryLogSubmitResponseSchema = statusOnlyResponseSchema(
  SUMMARY_LOG_STATUS.SUBMITTING,
  'SummaryLogSubmitResponse'
)
