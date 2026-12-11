import { VALIDATION_SEVERITY } from '#common/enums/index.js'

/** @import {ValidationSeverity} from '#common/enums/validation.js' */

/**
 * Ordered list of spreadsheet-location keys. Single source of truth — the
 * ValidationIssueLocation type below is derived from this array, so adding or
 * removing a key updates both the type and the iteration order.
 */
export const LOCATION_KEYS = /** @type {const} */ ([
  'sheet',
  'table',
  'row',
  'rowId',
  'column',
  'header',
  'field'
])

/**
 * Spreadsheet location for a validation issue. All fields optional because
 * meta-level issues have no row/column and table-level issues have no field.
 *
 * @typedef {{
 *   [K in typeof LOCATION_KEYS[number]]?: K extends 'row' ? number : string
 * }} ValidationIssueLocation
 */

/**
 * Additional context attached to a validation issue. Open by design — all
 * known fields are listed but the index signature permits arbitrary extras,
 * which `issueToErrorObject` copies through to the HTTP response meta. See
 * ADR 0020 for the HTTP response format mapping.
 *
 * @typedef {{
 *   location?: ValidationIssueLocation,
 *   expected?: unknown,
 *   actual?: unknown,
 *   errorCode?: string,
 *   [key: string]: unknown
 * }} ValidationIssueContext
 */

/**
 * Represents a single validation issue.
 *
 * @typedef {{
 *   severity: ValidationSeverity,
 *   category: string,
 *   message: string,
 *   code: string,
 *   context?: ValidationIssueContext
 * }} ValidationIssue
 *
 * - severity: One of VALIDATION_SEVERITY (fatal, error, warning)
 * - category: One of VALIDATION_CATEGORY (technical, business, parsing)
 * - message: Human-readable description for developers/logging (not sent to clients)
 * - code: Specific error code for i18n/translation (e.g., 'HEADER_REQUIRED')
 */

/**
 * Issue counts grouped by severity, plus the total.
 *
 * @typedef {{
 *   fatal: number,
 *   error: number,
 *   warning: number,
 *   total: number
 * }} ValidationIssueCounts
 */

/**
 * HTTP error object produced by issueToErrorObject (ADR 0020 format).
 *
 * @typedef {{
 *   type: string,
 *   meta?: Record<string, unknown>
 * }} HttpValidationError
 */

/** @param {Pick<ValidationIssue, 'severity'>} issue */
export const isFatalIssue = ({ severity }) =>
  severity === VALIDATION_SEVERITY.FATAL

/** @type {Readonly<Record<ValidationSeverity, boolean>>} */
const COUNTS_AGAINST_ROW = Object.freeze({
  [VALIDATION_SEVERITY.FATAL]: true,
  [VALIDATION_SEVERITY.ERROR]: true,
  [VALIDATION_SEVERITY.WARNING]: false
})

/** @param {Pick<ValidationIssue, 'severity'>} issue */
export const countsAgainstRow = ({ severity }) => COUNTS_AGAINST_ROW[severity]

/**
 * `code` is the generic category; `errorCode`, when given, names the rule.
 *
 * @param {ValidationIssue} issue
 * @returns {string}
 */
export const errorCodeOf = ({ code, context }) => context?.errorCode ?? code

/**
 * Collector returned by createValidationIssues. Accumulates issues and exposes
 * helpers for adding, querying, and transforming them. The add* methods return
 * the collector to support chaining.
 *
 * @typedef {{
 *   addIssue: (
 *     severity: ValidationSeverity,
 *     category: string,
 *     message: string,
 *     code: string,
 *     context?: ValidationIssueContext
 *   ) => ValidationIssuesCollector,
 *   addFatal: (
 *     category: string,
 *     message: string,
 *     code: string,
 *     context?: ValidationIssueContext
 *   ) => ValidationIssuesCollector,
 *   addError: (
 *     category: string,
 *     message: string,
 *     code: string,
 *     context?: ValidationIssueContext
 *   ) => ValidationIssuesCollector,
 *   addWarning: (
 *     category: string,
 *     message: string,
 *     code: string,
 *     context?: ValidationIssueContext
 *   ) => ValidationIssuesCollector,
 *   isFatal: () => boolean,
 *   isValid: () => boolean,
 *   hasIssues: () => boolean,
 *   getIssuesBySeverity: (severity: ValidationSeverity) => ValidationIssue[],
 *   getIssuesByCategory: (category: string) => ValidationIssue[],
 *   getIssuesByRow: () => Map<number, ValidationIssue[]>,
 *   groupBySeverity: () => Record<ValidationSeverity, ValidationIssue[]>,
 *   getAllIssues: () => ValidationIssue[],
 *   merge: (other: ValidationIssuesCollector) => ValidationIssuesCollector,
 *   getCounts: () => ValidationIssueCounts,
 *   getSummary: () => string,
 *   toErrorResponse: () => { issues: HttpValidationError[] }
 * }} ValidationIssuesCollector
 */

/**
 * Converts a validation issue to an error object suitable for HTTP responses
 *
 * Follows the format defined in ADR 0020: Summary Log Validation Output Formats
 *
 * @param {ValidationIssue} issue - The validation issue
 * @returns {HttpValidationError} Error object with type and meta
 *
 * @example
 * const httpIssues = summaryLog.validation.issues.map(issueToErrorObject)
 */
export const issueToErrorObject = (issue) => {
  const errorObj = {
    type: `${issue.category.toUpperCase()}_${issue.severity.toUpperCase()}`
  }

  if (issue.context) {
    const meta = {}

    for (const [key, value] of Object.entries(issue.context)) {
      if (value !== undefined) {
        meta[key] = value
      }
    }

    if (Object.keys(meta).length > 0) {
      errorObj.meta = meta
    }
  }

  return errorObj
}

/**
 * Creates methods for adding validation issues
 *
 * @param {ValidationIssue[]} issues - The issues array
 * @param {Object} result - The result object for chaining
 * @returns {Object} Methods for adding issues
 */
const createIssueAdders = (issues, result) => {
  const addIssue = (severity, category, message, code, context = {}) => {
    if (!code) {
      throw new Error('Validation issue code is required')
    }
    const issue = { severity, category, message, code }

    if (context && Object.keys(context).length > 0) {
      issue.context = context
    }

    issues.push(issue)
    return result
  }

  return {
    addIssue,
    addFatal: (category, message, code, context = {}) =>
      addIssue(VALIDATION_SEVERITY.FATAL, category, message, code, context),
    addError: (category, message, code, context = {}) =>
      addIssue(VALIDATION_SEVERITY.ERROR, category, message, code, context),
    addWarning: (category, message, code, context = {}) =>
      addIssue(VALIDATION_SEVERITY.WARNING, category, message, code, context)
  }
}

/**
 * Creates methods for querying validation issues
 *
 * @param {ValidationIssue[]} issues - The issues array
 * @returns {Object} Methods for querying issues
 */
const createIssueQueries = (issues) => {
  const getIssuesBySeverity = (severity) =>
    issues.filter((issue) => issue.severity === severity)

  const getIssuesByCategory = (category) =>
    issues.filter((issue) => issue.category === category)

  const getIssuesByRow = () => {
    const byRow = new Map()

    for (const issue of issues) {
      const row = issue.context?.location?.row

      if (row !== undefined) {
        if (!byRow.has(row)) {
          byRow.set(row, [])
        }

        byRow.get(row).push(issue)
      }
    }

    return byRow
  }

  return {
    isFatal: () => issues.some(isFatalIssue),
    isValid: () => !issues.some(countsAgainstRow),
    hasIssues: () => issues.length > 0,
    getIssuesBySeverity,
    getIssuesByCategory,
    getIssuesByRow,
    groupBySeverity: () => ({
      [VALIDATION_SEVERITY.FATAL]: getIssuesBySeverity(
        VALIDATION_SEVERITY.FATAL
      ),
      [VALIDATION_SEVERITY.ERROR]: getIssuesBySeverity(
        VALIDATION_SEVERITY.ERROR
      ),
      [VALIDATION_SEVERITY.WARNING]: getIssuesBySeverity(
        VALIDATION_SEVERITY.WARNING
      )
    }),
    getAllIssues: () => [...issues]
  }
}

/**
 * Calculates issue counts by severity
 *
 * @param {ValidationIssue[]} issues - The issues array
 * @param {Function} getIssuesBySeverity - Function to get issues by severity
 * @returns {Object} Counts by severity
 */
const calculateIssueCounts = (issues, getIssuesBySeverity) => ({
  fatal: getIssuesBySeverity(VALIDATION_SEVERITY.FATAL).length,
  error: getIssuesBySeverity(VALIDATION_SEVERITY.ERROR).length,
  warning: getIssuesBySeverity(VALIDATION_SEVERITY.WARNING).length,
  total: issues.length
})

/**
 * Generates a human-readable validation summary
 *
 * @param {Object} counts - Issue counts by severity
 * @returns {string} Summary message
 */
const generateSummaryMessage = (counts) => {
  if (counts.total === 0) {
    return 'Validation passed with no issues'
  }

  const parts = []
  if (counts.fatal > 0) {
    parts.push(`${counts.fatal} fatal`)
  }
  if (counts.error > 0) {
    parts.push(`${counts.error} error${counts.error === 1 ? '' : 's'}`)
  }
  if (counts.warning > 0) {
    parts.push(`${counts.warning} warning${counts.warning === 1 ? '' : 's'}`)
  }

  return `Validation completed with ${parts.join(', ')}`
}

/**
 * Creates methods for transforming validation issues
 *
 * @param {ValidationIssue[]} issues - The issues array
 * @param {Function} addIssue - Function to add an issue
 * @param {Function} getIssuesBySeverity - Function to get issues by severity
 * @param {Object} result - The result object for chaining
 * @returns {Object} Methods for transforming issues
 */
const createIssueTransformers = (
  issues,
  addIssue,
  getIssuesBySeverity,
  result
) => {
  const getCounts = () => calculateIssueCounts(issues, getIssuesBySeverity)

  const getSummary = () => {
    const counts = getCounts()
    return generateSummaryMessage(counts)
  }

  const merge = (otherIssues) => {
    if (!otherIssues || typeof otherIssues.getAllIssues !== 'function') {
      throw new TypeError('Can only merge validation issues objects')
    }
    for (const issue of otherIssues.getAllIssues()) {
      addIssue(
        issue.severity,
        issue.category,
        issue.message,
        issue.code,
        issue.context
      )
    }
    return result
  }

  return {
    merge,
    getCounts,
    getSummary,
    toErrorResponse: () => ({
      issues: issues.map((issue) => issueToErrorObject(issue))
    })
  }
}

/**
 * Creates a validation issues collector using a functional approach
 *
 * Collects and manages validation issues with support for different
 * severity levels and categorization
 *
 * @param {ValidationIssue[]} [initialIssues] - Issues to seed the collector with
 * @returns {ValidationIssuesCollector}
 *
 * @example
 * const issues = createValidationIssues()
 * issues.addError('business', 'Invalid data')
 * if (!issues.isValid()) {
 *   console.log(issues.getSummary())
 * }
 */
export const createValidationIssues = (initialIssues = []) => {
  /** @type {ValidationIssue[]} */
  const issues = [...initialIssues]
  const result = /** @type {ValidationIssuesCollector} */ ({})

  const adders = createIssueAdders(issues, result)
  const queries = createIssueQueries(issues)
  const transformers = createIssueTransformers(
    issues,
    adders.addIssue,
    queries.getIssuesBySeverity,
    result
  )

  Object.assign(result, adders, queries, transformers)

  return result
}
