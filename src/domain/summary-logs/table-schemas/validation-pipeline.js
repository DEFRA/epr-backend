/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { CalendarDate } from '#common/helpers/date-formatter.js' */
import {
  CLASSIFICATION_REASON,
  ORS_VALIDATION_DISABLED
} from './shared/classification-reason.js'

/** @import {AccreditationValidity} from '#domain/organisations/accreditation.js' */

/**
 * Resolved overseas sites lookup, or sentinel when ORS validation is disabled.
 * @typedef {Record<string, { validFrom: Date | null }> | typeof ORS_VALIDATION_DISABLED} OverseasSitesContext
 */

/**
 * What classifying a row reads of the previous year's accreditation. A load
 * exported under it is checked against its overseas sites, so the two come
 * together.
 *
 * The keys are absent for a template that does not link years, so the hash of
 * its summary log's context is unchanged (ADR-0058, ADR-0060). A null
 * `previousYearAccreditation` means the template links years and there is no
 * previous-year accreditation.
 * @typedef {{
 *   previousYearAccreditation?: null,
 *   previousYearOverseasSites?: undefined
 * } | {
 *   previousYearAccreditation: AccreditationValidity,
 *   previousYearOverseasSites: OverseasSitesContext
 * }} PreviousYearClassificationContext
 */

/**
 * What classifying a row reads of its own year's accreditation: null when there
 * is none.
 * @typedef {{
 *   accreditation: AccreditationValidity | null,
 *   overseasSites: OverseasSitesContext
 * }} CurrentYearClassificationContext
 */

/**
 * What classifying a row reads of its accreditations.
 * @typedef {CurrentYearClassificationContext & PreviousYearClassificationContext} ClassificationContext
 */

/**
 * Validation pipeline for summary log rows
 *
 * Implements the three-outcome classification model:
 * - REJECTED: Fails VAL010 (in-sheet validation of filled fields) → blocks submission
 * - EXCLUDED: Fails VAL011 (missing required fields) → excluded from Waste Balance
 * - INCLUDED: Passes all validation → contributes to Waste Balance
 */

/**
 * Result of classifying a row for waste balance calculation.
 *
 * - INCLUDED: row contributes to waste balance with a transaction amount
 * - EXCLUDED/IGNORED: row does not contribute (missing fields, PRN issued, outside date range, etc.)
 *
 * @typedef {Object} WasteBalanceClassificationReason
 * @property {string} code - The reason code (e.g. MISSING_REQUIRED_FIELD, PRN_ISSUED)
 * @property {string} [field] - The field name, when the reason is field-specific
 */

/**
 * @typedef {{ outcome: 'INCLUDED', reasons: WasteBalanceClassificationReason[], transactionAmount: number }} WasteBalanceIncludedResult
 */

/**
 * @typedef {{ outcome: 'EXCLUDED' | 'IGNORED', reasons: WasteBalanceClassificationReason[] }} WasteBalanceExcludedResult
 */

/**
 * @typedef {WasteBalanceIncludedResult | WasteBalanceExcludedResult} WasteBalanceClassificationResult
 */

/**
 * Classifies a row for waste balance calculation.
 *
 * @callback ClassifyForWasteBalance
 * @param {Record<string, any>} data - The row data
 * @param {ClassificationContext} context
 * @returns {WasteBalanceClassificationResult}
 */

/**
 * Row classification outcomes
 */
export const ROW_OUTCOME = Object.freeze({
  REJECTED: 'REJECTED',
  EXCLUDED: 'EXCLUDED',
  INCLUDED: 'INCLUDED',
  IGNORED: 'IGNORED'
})

/** @typedef {typeof ROW_OUTCOME[keyof typeof ROW_OUTCOME]} RowOutcome */

/**
 * Checks if a value is considered "filled"
 *
 * A value is unfilled if it is:
 * - null
 * - undefined
 * - empty string ''
 * - listed in the unfilledValues array for that field
 *
 * @param {any} value - The value to check
 * @param {readonly string[]} [unfilledValues=[]] - Field-specific values that indicate "unfilled"
 * @returns {boolean} True if the value is filled
 */
export const isFilled = (value, unfilledValues = []) => {
  if (value === null || value === undefined || value === '') {
    return false
  }
  const trimmed = typeof value === 'string' ? value.trim() : value
  if (trimmed === '') {
    return false
  }
  return !unfilledValues.includes(trimmed)
}

/**
 * Filters a row to only include filled fields
 *
 * @param {Record<string, any>} row - The row data
 * @param {Record<string, readonly string[]>} unfilledValues - Per-field unfilled value definitions
 * @returns {Record<string, any>} Row containing only filled fields
 */
export const filterToFilled = (row, unfilledValues) => {
  const result = {}
  for (const [field, value] of Object.entries(row)) {
    const fieldUnfilledValues = unfilledValues[field] || []
    if (isFilled(value, fieldUnfilledValues)) {
      result[field] = value
    }
  }
  return result
}

/**
 * Applies a table schema's coercion rules to a row, returning the row with
 * Joi-coerced values overlaid on the original data.
 *
 * Joi's coercion rules (see custom-joi.js, field-schemas.js) define the
 * canonical representation of each field — e.g. numeric supplier names
 * become strings, three-digit IDs are zero-padded, dates become
 * YYYY-MM-DD strings. Validation produces these as the `value` output;
 * this helper exposes them so persistence and validation paths can share
 * the same coerced shape.
 *
 * @param {Record<string, any>} row - The row data
 * @param {{ unfilledValues: Record<string, readonly string[]>, validationSchema: import('joi').ObjectSchema }} tableSchema
 * @param {RowValidationOptions} [options]
 * @returns {{ data: Record<string, any>, error: import('joi').ValidationError | undefined }} Coerced data merged with original row, plus any Joi error
 */
export const coerceRowData = (
  row,
  { unfilledValues, validationSchema },
  options = {}
) => {
  const filledFields = filterToFilled(row, unfilledValues)
  const { value: coercedFields, error } = validationSchema.validate(
    filledFields,
    { context: options }
  )
  return { data: { ...row, ...coercedFields }, error }
}

/**
 * @typedef {{ summaryLogYear: Year, createdAt: Date, registeredOnly: boolean, rejectsFutureDates: boolean }} SummaryLogValidationOptions
 */

/**
 * @typedef {{ summaryLogYear?: undefined, filledIn?: undefined, suppliedFields?: undefined } | (SummaryLogValidationOptions & { filledIn?: true, suppliedFields?: readonly string[] })} RowValidationOptions
 * The Joi context a row is validated in. Without a summary log, as when
 * exporting stored rows, dates are not checked against its year. `filledIn`
 * marks a row filled in from a previous-year row (ADR-0060), and
 * `suppliedFields` the columns that row supplies itself.
 */

/**
 * The Joi context a field or row rule runs in.
 *
 * @param {import('joi').CustomHelpers} helpers
 * @returns {RowValidationOptions}
 */
export const rowValidationOptionsOf = (helpers) =>
  // Joi types its context as an open record; the validators below set it.
  /** @type {RowValidationOptions} */ (helpers.prefs.context ?? {})

/**
 * Issue from validation pipeline when a field fails schema validation (VAL010)
 * @typedef {{ code: 'VALIDATION_ERROR', field?: string | number, message: string, type: string, expected?: unknown, deadline?: CalendarDate }} ValidationErrorIssue
 */

/**
 * Issue from validation pipeline when a required field is missing (VAL011)
 * @typedef {{ code: 'MISSING_REQUIRED_FIELD', field: string, message?: undefined }} MissingFieldIssue
 */

/**
 * Union of all issue types from the validation pipeline
 * @typedef {ValidationErrorIssue | MissingFieldIssue} RowClassificationIssue
 */

/**
 * @param {import('joi').ValidationErrorItem} detail
 * @param {string | number | undefined} [field] - Defaults to the detail's own
 *   field: path[0] for a field-level validator, context.field for an
 *   object-level one such as a calculation check
 * @returns {ValidationErrorIssue}
 */
export const toValidationErrorIssue = (
  detail,
  field = detail.path[0] ?? detail.context?.field
) => ({
  code: 'VALIDATION_ERROR',
  field,
  message: detail.message,
  type: detail.type,
  ...(detail.context?.expected !== undefined && {
    expected: detail.context.expected
  }),
  ...(detail.context?.deadline !== undefined && {
    deadline: detail.context.deadline
  })
})

/**
 * Maps a classifyForWasteBalance result to a classifyRow result.
 *
 * Only MISSING_REQUIRED_FIELD reasons are relevant to the validation pipeline.
 * Other exclusion reasons (PRN_ISSUED, OUTSIDE_ACCREDITATION_PERIOD) indicate
 * the row had all required fields but was excluded for waste balance reasons —
 * from classifyRow's perspective, those rows are INCLUDED (passed validation).
 *
 * @param {WasteBalanceClassificationResult} wasteBalanceResult
 * @returns {{ outcome: RowOutcome, issues: RowClassificationIssue[] }}
 */
const mapWasteBalanceResult = (wasteBalanceResult) => {
  const missingFieldReasons = wasteBalanceResult.reasons.filter(
    (reason) => reason.code === CLASSIFICATION_REASON.MISSING_REQUIRED_FIELD
  )

  if (missingFieldReasons.length > 0) {
    return {
      outcome: ROW_OUTCOME.EXCLUDED,
      issues: missingFieldReasons.map((reason) => ({
        code: CLASSIFICATION_REASON.MISSING_REQUIRED_FIELD,
        field: /** @type {string} */ (reason.field)
      }))
    }
  }

  // EXCLUDED with no reasons means the table does not contribute to waste balance
  if (
    wasteBalanceResult.outcome === ROW_OUTCOME.EXCLUDED &&
    wasteBalanceResult.reasons.length === 0
  ) {
    return {
      outcome: ROW_OUTCOME.EXCLUDED,
      issues: []
    }
  }

  // INCLUDED or EXCLUDED/IGNORED for non-missing-field reasons (e.g. PRN_ISSUED)
  // means all required fields were present — row passes validation
  return {
    outcome: ROW_OUTCOME.INCLUDED,
    issues: []
  }
}

/**
 * Classifies a row based on the validation pipeline
 *
 * Pipeline steps:
 * 1. Filter to filled fields only
 * 2. VAL010: Validate filled fields against schema → REJECTED if fails
 * 3. VAL011: Check required fields are present → EXCLUDED if missing
 * 4. All pass → INCLUDED
 *
 * The returned `data` is the row with Joi's coerced values applied
 * (e.g. numeric supplier names → strings, 3-digit ID numbers → padded
 * strings, Date objects → YYYY-MM-DD strings). Unfilled fields from
 * the original row are preserved.
 *
 * @param {Record<string, any>} row - The row data
 * @param {Object} tableSchema - The table schema
 * @param {Record<string, readonly string[]>} tableSchema.unfilledValues - Per-field unfilled values
 * @param {import('joi').ObjectSchema} tableSchema.validationSchema - Joi schema for VAL010
 * @param {ClassifyForWasteBalance | null} [tableSchema.classifyForWasteBalance] - Waste balance classifier
 * @param {SummaryLogValidationOptions & { filledIn?: true, suppliedFields?: readonly string[] }} options
 * @returns {{ outcome: RowOutcome, issues: RowClassificationIssue[], data: Record<string, any> }}
 */
export const classifyRow = (row, tableSchema, options) => {
  // Steps 1 & 2: Filter to filled fields and run VAL010 validation.
  // The coerced data is propagated to all return paths so persistence sees
  // the schema's canonical types, not the raw shapes ExcelJS produced.
  const { data, error } = coerceRowData(row, tableSchema, options)

  if (error) {
    return {
      outcome: ROW_OUTCOME.REJECTED,
      issues: error.details.map((detail) => toValidationErrorIssue(detail)),
      data
    }
  }

  // Step 3: VAL011 - Check required fields are present
  // Schemas without classifyForWasteBalance have no waste balance, so all
  // rows are EXCLUDED — there's nothing to include them in.
  if (!tableSchema.classifyForWasteBalance) {
    return {
      outcome: ROW_OUTCOME.EXCLUDED,
      issues: [],
      data
    }
  }

  // The validation pipeline only needs the required-fields check from
  // classifyForWasteBalance. Accreditation is null because the pipeline
  // doesn't have that context — isAccreditedAtDates treats
  // null accreditation as "within range", so subsequent checks are skipped.
  // ORS validation is disabled because the pipeline doesn't have ORS data.
  const wasteBalanceResult = tableSchema.classifyForWasteBalance(row, {
    accreditation: null,
    overseasSites: ORS_VALIDATION_DISABLED
  })
  return { ...mapWasteBalanceResult(wasteBalanceResult), data }
}
