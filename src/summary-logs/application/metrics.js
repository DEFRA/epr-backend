import {
  buildDimensions,
  incrementCounter,
  recordDuration,
  timed
} from '#common/helpers/metrics.js'

/** @import {ProcessingType} from '#summary-logs/domain/meta-fields.js' */

/**
 * @typedef {string} SummaryLogStatus
 * @typedef {'fatal'|'error'|'warning'} ValidationSeverity
 * @typedef {'technical'|'business'} ValidationCategory
 * @typedef {'REJECTED'|'EXCLUDED'|'INCLUDED'} RowOutcome
 */

/**
 * @typedef {Object} StatusTransitionDimensions
 * @property {SummaryLogStatus} status
 * @property {ProcessingType} [processingType]
 * @property {string} [reason] - why a summary log was superseded
 */

/**
 * @typedef {Object} ProcessingTypeDimensions
 * @property {ProcessingType} [processingType]
 */

/**
 * @typedef {Object} ValidationIssueDimensions
 * @property {ValidationSeverity} severity
 * @property {ValidationCategory} category
 * @property {ProcessingType} processingType
 */

/**
 * @typedef {Object} RejectedLinkedRowDimensions
 * @property {ProcessingType} processingType
 * @property {string} errorCode - the issue's `errorCode`, or its `code` when it has none
 */

/**
 * @typedef {Object} RowOutcomeDimensions
 * @property {RowOutcome} outcome
 * @property {ProcessingType} processingType
 */

/**
 * Records a summary log status transition metric
 * @param {StatusTransitionDimensions} dimensions
 */
async function recordStatusTransition({ status, processingType, reason }) {
  await incrementCounter(
    'summaryLog.statusTransition',
    buildDimensions({ status, processingType, reason })
  )
}

/**
 * Records the count of waste records created during submission
 * @param {ProcessingTypeDimensions} dimensions
 * @param {number} count - The number of records created
 */
async function recordWasteRecordsCreated({ processingType }, count) {
  await incrementCounter(
    'summaryLog.wasteRecords',
    buildDimensions({ operation: 'created', processingType }),
    count
  )
}

/**
 * Records the count of waste records updated during submission
 * @param {ProcessingTypeDimensions} dimensions
 * @param {number} count - The number of records updated
 */
async function recordWasteRecordsUpdated({ processingType }, count) {
  await incrementCounter(
    'summaryLog.wasteRecords',
    buildDimensions({ operation: 'updated', processingType }),
    count
  )
}

/**
 * Records how many of this submission's changed rows carry
 * December-attributable tonnage
 * @param {ProcessingTypeDimensions} dimensions
 * @param {number} count - The number of December-attributable changed rows
 */
async function recordDecemberWasteRows({ processingType }, count) {
  await incrementCounter(
    'summaryLog.decemberWasteRows',
    buildDimensions({ processingType }),
    count
  )
}

/**
 * Records how many rows of an upload name a previous year's row
 * @param {ProcessingTypeDimensions} dimensions
 * @param {number} count
 */
async function recordLinkedRows({ processingType }, count) {
  await incrementCounter(
    'summaryLog.linkedRows',
    buildDimensions({ processingType }),
    count
  )
}

/**
 * Records how many linked rows of an upload one error code rejects
 * @param {RejectedLinkedRowDimensions} dimensions
 * @param {number} count
 */
async function recordRejectedLinkedRows({ processingType, errorCode }, count) {
  await incrementCounter(
    'summaryLog.linkedRows.rejected',
    buildDimensions({ processingType, errorCode }),
    count
  )
}

/**
 * Records how many submitted later-year rows link to rows a previous-year
 * upload adjusts (ADR-0062)
 * @param {ProcessingTypeDimensions} dimensions
 * @param {number} count
 */
async function recordAffectedLaterYearRows({ processingType }, count) {
  await incrementCounter(
    'summaryLog.affectedLaterYearRows',
    buildDimensions({ processingType }),
    count
  )
}

/**
 * Records how many rows an upload lists as correcting a previous-year row
 * after its correction deadline
 * @param {ProcessingTypeDimensions} dimensions
 * @param {number} count
 */
async function recordPreviousYearCorrectionsAfterDeadline(
  { processingType },
  count
) {
  await incrementCounter(
    'summaryLog.previousYearCorrectionsAfterDeadline',
    buildDimensions({ processingType }),
    count
  )
}

/**
 * Records the duration of a validation operation
 * @param {ProcessingTypeDimensions} dimensions
 * @param {number} durationMs - The duration in milliseconds
 */
async function recordValidationDuration({ processingType }, durationMs) {
  await recordDuration(
    'summaryLog.validation.duration',
    buildDimensions({ processingType }),
    durationMs
  )
}

/**
 * Executes a function and records its duration as the submission metric
 * @template T
 * @param {ProcessingTypeDimensions} dimensions
 * @param {() => Promise<T> | T} fn - The function to execute
 * @returns {Promise<T>} The result of the function
 */
async function timedSubmission({ processingType }, fn) {
  return timed(
    'summaryLog.submission.duration',
    buildDimensions({ processingType }),
    fn
  )
}

/**
 * Records a validation issue metric
 * @param {ValidationIssueDimensions} dimensions
 * @param {number} count - The number of issues
 */
async function recordValidationIssues(
  { severity, category, processingType },
  count
) {
  await incrementCounter(
    'summaryLog.validation.issues',
    buildDimensions({ severity, category, processingType }),
    count
  )
}

/**
 * Records a row outcome metric
 * @param {RowOutcomeDimensions} dimensions
 * @param {number} count - The number of rows
 */
async function recordRowOutcome({ outcome, processingType }, count) {
  await incrementCounter(
    'summaryLog.rows.outcome',
    buildDimensions({ outcome, processingType }),
    count
  )
}

/**
 * @typedef {Object} SummaryLogMetrics
 * @property {(dimensions: StatusTransitionDimensions) => Promise<void>} recordStatusTransition - Records a status transition metric
 * @property {(dimensions: ProcessingTypeDimensions, count: number) => Promise<void>} recordWasteRecordsCreated - Records count of waste records created
 * @property {(dimensions: ProcessingTypeDimensions, count: number) => Promise<void>} recordWasteRecordsUpdated - Records count of waste records updated
 * @property {(dimensions: ProcessingTypeDimensions, count: number) => Promise<void>} recordDecemberWasteRows - Records count of December-attributable changed rows
 * @property {(dimensions: ProcessingTypeDimensions, count: number) => Promise<void>} recordLinkedRows
 * @property {(dimensions: RejectedLinkedRowDimensions, count: number) => Promise<void>} recordRejectedLinkedRows
 * @property {(dimensions: ProcessingTypeDimensions, count: number) => Promise<void>} recordAffectedLaterYearRows
 * @property {(dimensions: ProcessingTypeDimensions, count: number) => Promise<void>} recordPreviousYearCorrectionsAfterDeadline
 * @property {(dimensions: ProcessingTypeDimensions, durationMs: number) => Promise<void>} recordValidationDuration - Records validation duration metric
 * @property {<T>(dimensions: ProcessingTypeDimensions, fn: () => Promise<T> | T) => Promise<T>} timedSubmission - Executes function and records submission duration
 * @property {(dimensions: ValidationIssueDimensions, count: number) => Promise<void>} recordValidationIssues - Records validation issues metric
 * @property {(dimensions: RowOutcomeDimensions, count: number) => Promise<void>} recordRowOutcome - Records row outcome metric
 */

/** @type {SummaryLogMetrics} */
export const summaryLogMetrics = {
  recordStatusTransition,
  recordWasteRecordsCreated,
  recordWasteRecordsUpdated,
  recordDecemberWasteRows,
  recordLinkedRows,
  recordRejectedLinkedRows,
  recordAffectedLaterYearRows,
  recordPreviousYearCorrectionsAfterDeadline,
  recordValidationDuration,
  timedSubmission,
  recordValidationIssues,
  recordRowOutcome
}
