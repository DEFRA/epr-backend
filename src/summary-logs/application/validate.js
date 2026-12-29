/** @import {SummaryLogId} from '#summary-logs/domain/ids.js' */
import { SpreadsheetValidationError } from '#common/helpers/spreadsheet/spreadsheet-validation-error.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES,
  VALIDATION_CATEGORY,
  VALIDATION_CODE
} from '#common/enums/index.js'
import { createValidationIssues } from '#common/validation/validation-issues.js'
import {
  SUMMARY_LOG_STATUS,
  transitionStatus
} from '#summary-logs/domain/status.js'
import { PermanentError } from '#server/queue-consumer/permanent-error.js'

import { SUMMARY_LOG_META_FIELDS } from '#summary-logs/domain/meta-fields.js'
import { summaryLogContextOf } from './classification-context.js'
import { summaryLogRowIssuesOf } from './summary-log-row-checks.js'
import {
  classifyLoads,
  fetchPeriodicReport,
  filterWasteBalanceRecords
} from './classify-and-persist.js'
import { withPeriodsRequiringResubmission } from './periods-requiring-resubmission.js'
import { logValidationIssues } from './validate-issue-logging.js'
import { validateMetaBusiness } from './validations/meta-business.js'
import { validateMetaSyntax } from './validations/meta-syntax.js'
import { capIssuesForStorage } from './cap-issues-for-storage.js'
import { registrationForSummaryLog } from './registration-for-summary-log.js'
import {
  recordAffectedLaterYearRowsMetric,
  recordPreviousYearCorrectionsAfterDeadlineMetric,
  recordValidationMetrics
} from './validation-metrics.js'
import { stageSubmission } from './stage-submission.js'
import { loadSubmittedRowStatesByKey } from './submitted-row-states-by-key.js'
import { affectedLaterYearRowsOf } from './affected-later-year-rows.js'
import { previousYearCorrectionsAfterDeadlineOf } from './previous-year-corrections-after-deadline.js'

export { MAX_VALIDATION_ISSUES } from './validate-issue-logging.js'
export { MAX_ACTUAL_LENGTH } from './cap-issues-for-storage.js'

/** @import {ValidatedWasteRecord} from '#summary-logs/application/transform-from-summary-log.js' */
/** @import {TypedLogger} from '#common/helpers/logging/logger.js' */
/** @import {ValidationIssuesCollector} from '#common/validation/validation-issues.js' */
/** @import {SummaryLogRegistration} from './registration-for-summary-log.js' */
/** @import {ParsedSummaryLog} from '#summary-logs/domain/extractor/port.js' */
/** @import {OrganisationReadRepository} from '#organisation-read-model/index.js' */
/** @import {SummaryLog} from '#summary-logs/domain/model.js' */
/** @import {SummaryLogStatus} from '#summary-logs/domain/status.js' */
/** @import {SummaryLogsRepository, SummaryLogVersion} from '#summary-logs/repository/port.js' */
/** @import {SummaryLogRowStatesRepository} from '#waste-records/index.js' */
/** @import {WasteBalanceLedgerRepository} from '#waste-balances/index.js' */
/** @import {SubmittedSummaryLog} from './validate-issue-logging.js' */
/** @import {SummaryLogExtractor} from './extractor.js' */
/** @import {Loads} from '#summary-logs/domain/loads-schema.js' */
/** @import {LoadsByReportingPeriod} from '#summary-logs/domain/loads-by-period-status-schema.js' */
/** @import {ReportsService} from '#reports/index.js' */
/** @import {SummaryLogContext} from './classification-context.js' */
/** @import {SummaryLogCommit} from '#summary-logs/domain/commit.js' */
/** @import {AffectedLaterYearRows} from '#summary-logs/domain/affected-later-year-rows-schema.js' */
/** @import {PreviousYearCorrectedRow, PreviousYearCorrectionsAfterDeadline} from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js' */
/** @import {LinkedRowPosition} from './validations/cross-year/index.js' */

/**
 * @param {{
 *   summaryLogExtractor: SummaryLogExtractor,
 *   summaryLog: SummaryLog,
 *   loggingContext: string,
 *   logger: TypedLogger
 * }} params
 * @returns {Promise<ParsedSummaryLog>}
 */
const extractSummaryLog = async ({
  summaryLogExtractor,
  summaryLog,
  loggingContext,
  logger
}) => {
  const parsed = await summaryLogExtractor.extract(summaryLog, { logger })

  logger.info({
    message: `Extracted summary log file: ${loggingContext}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.PROCESS_SUCCESS
    }
  })

  return parsed
}

/**
 * @param {{
 *   organisationReadRepository: OrganisationReadRepository,
 *   summaryLog: SubmittedSummaryLog,
 *   loggingContext: string,
 *   logger: TypedLogger
 * }} params
 * @returns {Promise<SummaryLogRegistration>}
 */
const fetchRegistration = async ({
  organisationReadRepository,
  summaryLog,
  loggingContext,
  logger
}) => {
  const registration = await registrationForSummaryLog(
    organisationReadRepository,
    summaryLog
  )

  logger.info({
    message: `Fetched registration: ${loggingContext}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.PROCESS_SUCCESS
    }
  })

  return registration
}

/**
 * @typedef {Object.<string, *>} ExtractedMeta
 * Metadata values extracted from parsed summary log (key: field name, value: field value)
 */

/**
 * @typedef {Object} ValidationResult
 * @property {ValidationIssuesCollector} issues - Validation issues object with methods like getAllIssues(), isFatal()
 * @property {ValidatedWasteRecord[]|null} wasteRecords - Waste records with validation issues (null if transformation not reached)
 * @property {LinkedRowPosition[]} linkedRows - The rows that name a previous year's row (empty if the row checks were not reached)
 * @property {PreviousYearCorrectedRow[]} rowsCorrectedAfterDeadline - The rows that correct a previous year's row after its correction deadline (empty if the row checks were not reached)
 * @property {ExtractedMeta} [meta] - Extracted metadata values (only present after successful extraction)
 * @property {SummaryLogRegistration} [registration] - Registration fetched during validation
 * @property {SummaryLogContext} [classificationContext] - What the rows are read against, once meta syntax has chosen the template and the registration is read
 */

/**
 * Extracts just the values from parsed metadata entries
 * @param {Object<string, {value: *}>} parsedMeta - Parsed metadata with value/location objects
 * @returns {ExtractedMeta} Object with field names mapped to their values
 */
const extractMetaValues = (parsedMeta) => {
  return Object.fromEntries(
    Object.entries(parsedMeta)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, entry.value])
  )
}

/**
 * @param {Error & { code?: string }} error
 * @param {ValidationIssuesCollector} issues
 * @param {string} loggingContext
 * @param {TypedLogger} logger
 */
const handleValidationFailure = (error, issues, loggingContext, logger) => {
  if (error instanceof SpreadsheetValidationError) {
    logger.warn({
      err: error,
      message: `Invalid summary log file: ${loggingContext}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
      }
    })
    issues.addFatal(VALIDATION_CATEGORY.TECHNICAL, error.message, error.code)
  } else {
    logger.error({
      err: error,
      message: `Failed to validate summary log file: ${loggingContext}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
      }
    })
    issues.addFatal(
      VALIDATION_CATEGORY.TECHNICAL,
      error.message,
      VALIDATION_CODE.VALIDATION_SYSTEM_ERROR
    )
  }
}

/**
 * Performs all validation checks on a summary log
 *
 * Implements a four-level short-circuit validation strategy:
 *
 * Level 1: Meta Syntax (FATAL)
 *   - Validates structural correctness of meta fields
 *   - Stops on fatal errors
 *
 * Level 2: Meta Business (FATAL/ERROR)
 *   - Validates meta fields against registration business rules
 *   - Stops on fatal errors
 *
 * Level 3: Data Syntax (ERROR/WARNING)
 *   - Validates structural correctness of data table rows
 *   - Attaches issues directly to rows for downstream processing
 *   - Continues even with errors (non-fatal)
 *
 * Level 4: Transform & Data Business (FATAL/ERROR/WARNING)
 *   - Transforms validated rows into waste records with issues attached
 *   - Sequential row validation: ensures no rows removed from previous uploads
 *   - Stops on fatal errors
 *
 * Converts any exceptions to fatal technical issues.
 *
 * @param {ValidationCheckParams} params
 * @returns {Promise<ValidationResult>}
 */
const performValidationChecks = async (params) => {
  /** @type {ValidationResult} */
  const result = {
    issues: createValidationIssues(),
    wasteRecords: null,
    linkedRows: [],
    rowsCorrectedAfterDeadline: []
  }

  try {
    await runValidationChecks(params, result)
  } catch (error) {
    handleValidationFailure(
      /** @type {Error & { code?: string }} */ (error),
      result.issues,
      params.loggingContext,
      params.logger
    )
  }

  return result
}

/**
 * @typedef {{
 *   summaryLog: SubmittedSummaryLog,
 *   loggingContext: string,
 *   logger: TypedLogger,
 *   summaryLogExtractor: SummaryLogExtractor,
 *   organisationReadRepository: OrganisationReadRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository
 * }} ValidationCheckParams
 */

/**
 * Runs the checks in order, recording each step's outcome on `result` as it
 * goes, and stops at the first fatal issue.
 *
 * @param {ValidationCheckParams} params
 * @param {ValidationResult} result
 */
const runValidationChecks = async (
  {
    summaryLog,
    loggingContext,
    logger,
    summaryLogExtractor,
    organisationReadRepository,
    summaryLogRowStatesRepository,
    ledgerRepository
  },
  result
) => {
  const { issues } = result
  const parsed = await extractSummaryLog({
    summaryLogExtractor,
    summaryLog,
    loggingContext,
    logger
  })

  const meta = extractMetaValues(parsed.meta)
  result.meta = meta

  issues.merge(validateMetaSyntax({ parsed, year: summaryLog.year }))

  if (issues.isFatal()) {
    return
  }

  const registration = await fetchRegistration({
    organisationReadRepository,
    summaryLog,
    loggingContext,
    logger
  })
  result.registration = registration
  const { context: classificationContext, previousYearSubmission } =
    await summaryLogContextOf({
      ledgerRepository,
      organisationReadRepository,
      summaryLog,
      registration,
      processingType: meta.PROCESSING_TYPE
    })
  result.classificationContext = classificationContext
  issues.merge(validateMetaBusiness({ parsed, registration, loggingContext }))

  if (issues.isFatal()) {
    return
  }

  const rowChecks = await summaryLogRowIssuesOf({
    summaryLog,
    meta,
    parsed,
    classificationContext,
    previousYearSubmission,
    summaryLogRowStatesRepository,
    ledgerRepository
  })
  result.wasteRecords = rowChecks.wasteRecords
  result.linkedRows = rowChecks.linkedRows
  result.rowsCorrectedAfterDeadline = rowChecks.rowsCorrectedAfterDeadline
  issues.merge(rowChecks.issues)
}

/**
 * @param {{ summaryLog: SummaryLog, version: number }} result
 * @param {SummaryLogId} summaryLogId
 * @returns {{ version: number, summaryLog: SubmittedSummaryLog }}
 */
const assertValidatingStatus = (result, summaryLogId) => {
  if (result.summaryLog.status !== SUMMARY_LOG_STATUS.VALIDATING) {
    throw new PermanentError(
      `Summary log must be in validating status. Current status: ${result.summaryLog.status}`
    )
  }

  if (!result.summaryLog.createdAt) {
    throw new PermanentError(
      `Summary log has no createdAt: summaryLogId=${summaryLogId}`
    )
  }

  return /** @type {{ version: number, summaryLog: SubmittedSummaryLog }} */ (
    result
  )
}

/**
 * @param {TypedLogger} logger
 * @param {string} message
 * @param {string} action
 */
const logServerEvent = (logger, message, action) =>
  logger.info({
    message,
    event: { category: LOGGING_EVENT_CATEGORIES.SERVER, action }
  })

/**
 * Persists the validation result to the summary log document.
 *
 * @param {Object} params
 * @param {ValidationIssuesCollector} params.issues
 * @param {SummaryLogCommit | null} params.commit
 * @param {Loads | null} params.loads
 * @param {LoadsByReportingPeriod | null} params.loadsByReportingPeriod
 * @param {AffectedLaterYearRows | null} params.affectedLaterYearRows
 * @param {PreviousYearCorrectionsAfterDeadline | null} params.previousYearCorrectionsAfterDeadline
 * @param {ExtractedMeta | undefined} params.meta
 * @param {SummaryLogStatus} params.status
 * @param {SummaryLog} params.summaryLog
 * @param {SummaryLogId} params.summaryLogId
 * @param {SummaryLogsRepository} params.summaryLogsRepository
 * @param {number} params.version
 * @returns {Promise<SummaryLogVersion>} The summary log as written
 */
const persistValidationResult = async ({
  issues,
  commit,
  loads,
  loadsByReportingPeriod,
  affectedLaterYearRows,
  previousYearCorrectionsAfterDeadline,
  meta,
  status,
  summaryLog,
  summaryLogId,
  summaryLogsRepository,
  version
}) => {
  const allIssues = issues.getAllIssues()
  const cappedIssues = capIssuesForStorage(allIssues)

  return summaryLogsRepository.update(summaryLogId, version, {
    ...transitionStatus(summaryLog, status),
    validation: {
      issues: cappedIssues,
      counts: issues.getCounts()
    },
    ...(loads && { loads }),
    ...(loadsByReportingPeriod && { loadsByReportingPeriod }),
    ...(affectedLaterYearRows && { affectedLaterYearRows }),
    ...(previousYearCorrectionsAfterDeadline && {
      previousYearCorrectionsAfterDeadline
    }),
    ...(commit && { commit }),
    ...(meta && { meta })
  })
}

/**
 * What this upload changes compared with the registration's submitted rows
 * and periodic reports, ready to persist.
 */
const compareWithSubmitted = async ({
  status,
  summaryLogId,
  processingType,
  wasteBalanceRecords,
  wasteRecords,
  rowsCorrectedAfterDeadline,
  registration,
  classificationContext,
  summaryLog,
  organisationReadRepository,
  summaryLogRowStatesRepository,
  ledgerRepository,
  reportsService,
  logger
}) => {
  const periodicReport = await fetchPeriodicReport({
    registration,
    status,
    summaryLog,
    reportsService
  })

  const submittedRowStatesByKey = await loadSubmittedRowStatesByKey({
    ledgerRepository,
    summaryLogRowStatesRepository,
    summaryLog
  })

  const { loads, loadsByReportingPeriod, recordChanges } = classifyLoads({
    status,
    wasteBalanceRecords,
    wasteRecords,
    periodicReport,
    classificationContext,
    registration,
    submittedRowStatesByKey
  })

  const withResubmissions = await withPeriodsRequiringResubmission({
    loadsByReportingPeriod,
    periodicReport,
    wasteRecords,
    registration,
    classificationContext,
    summaryLog,
    summaryLogId,
    reportsService,
    summaryLogRowStatesRepository,
    logger
  })

  const affectedLaterYearRows = await affectedLaterYearRowsOf({
    processingType,
    recordChanges,
    summaryLog,
    organisationReadRepository,
    ledgerRepository,
    summaryLogRowStatesRepository
  })

  const previousYearCorrectionsAfterDeadline =
    previousYearCorrectionsAfterDeadlineOf({
      summaryLogYear: summaryLog.year,
      classificationContext,
      recordChanges,
      submittedRowStatesByKey,
      wasteRecords,
      rowsCorrectedAfterDeadline
    })

  return {
    loads,
    loadsByReportingPeriod: withResubmissions,
    affectedLaterYearRows,
    previousYearCorrectionsAfterDeadline,
    recordChanges
  }
}

/**
 * Compares the upload with what is submitted, stages its changes and persists
 * the validation result.
 */
const compareAndPersistResult = async ({
  issues,
  status,
  summaryLogId,
  processingType,
  wasteBalanceRecords,
  wasteRecords,
  rowsCorrectedAfterDeadline,
  registration,
  classificationContext,
  meta,
  summaryLog,
  summaryLogsRepository,
  organisationReadRepository,
  summaryLogRowStatesRepository,
  ledgerRepository,
  version,
  reportsService,
  logger
}) => {
  const {
    loads,
    loadsByReportingPeriod,
    affectedLaterYearRows,
    previousYearCorrectionsAfterDeadline,
    recordChanges
  } = await compareWithSubmitted({
    status,
    summaryLogId,
    processingType,
    wasteBalanceRecords,
    wasteRecords,
    rowsCorrectedAfterDeadline,
    registration,
    classificationContext,
    summaryLog,
    organisationReadRepository,
    summaryLogRowStatesRepository,
    ledgerRepository,
    reportsService,
    logger
  })

  // Last before the status update: a retry after the row write fails
  // permanently, so nothing else that can fail belongs between the two.
  const commit = recordChanges
    ? await stageSubmission({
        summaryLog,
        wasteRecords,
        classificationContext,
        recordChanges,
        summaryLogRowStatesRepository
      })
    : null

  const writtenSummaryLog = await persistValidationResult({
    issues,
    commit,
    loads,
    loadsByReportingPeriod,
    affectedLaterYearRows,
    previousYearCorrectionsAfterDeadline,
    meta,
    status,
    summaryLog,
    summaryLogId,
    summaryLogsRepository,
    version
  })
  // After the status update, so a redelivered validation does not count again
  await recordAffectedLaterYearRowsMetric(affectedLaterYearRows, processingType)
  await recordPreviousYearCorrectionsAfterDeadlineMetric(
    previousYearCorrectionsAfterDeadline,
    processingType
  )
  return writtenSummaryLog
}

/**
 * Reads the summary log, checks it is still validating and logs the start.
 *
 * @param {{
 *   summaryLogId: SummaryLogId,
 *   minimumVersion: number,
 *   summaryLogsRepository: SummaryLogsRepository,
 *   logger: TypedLogger
 * }} params
 */
const startValidation = async ({
  summaryLogId,
  minimumVersion,
  summaryLogsRepository,
  logger
}) => {
  const { version, summaryLog } = assertValidatingStatus(
    await summaryLogsRepository.findById(summaryLogId, minimumVersion),
    summaryLogId
  )
  const { id: fileId, name: filename } = summaryLog.file
  const loggingContext = `summaryLogId=${summaryLogId}, fileId=${fileId}, filename=${filename}`

  logServerEvent(
    logger,
    `Summary log validation started: ${loggingContext}`,
    LOGGING_EVENT_ACTIONS.START_SUCCESS
  )

  return { version, summaryLog, loggingContext }
}

/** @param {ValidationIssuesCollector} issues */
const statusAfterValidation = (issues) =>
  issues.isFatal() ? SUMMARY_LOG_STATUS.INVALID : SUMMARY_LOG_STATUS.VALIDATED

/**
 * Runs the checks, logs their issues and records the validation metrics.
 *
 * @param {ValidationCheckParams & { summaryLogId: SummaryLogId }} params
 */
const validateAndRecordMetrics = async ({ summaryLogId, ...params }) => {
  const validationStart = Date.now()
  const {
    issues,
    wasteRecords,
    linkedRows,
    rowsCorrectedAfterDeadline,
    meta,
    registration,
    classificationContext
  } = await performValidationChecks(params)

  const { summaryLog, logger } = params
  logValidationIssues({ summaryLogId, summaryLog, issues, logger })

  const processingType = meta?.[SUMMARY_LOG_META_FIELDS.PROCESSING_TYPE]
  const status = statusAfterValidation(issues)
  const wasteBalanceRecords = filterWasteBalanceRecords(
    wasteRecords,
    classificationContext?.tableSchemas
  )

  await recordValidationMetrics({
    issues,
    processingType,
    status,
    validationDurationMs: Date.now() - validationStart,
    wasteBalanceRecords,
    linkedRows
  })

  return {
    issues,
    status,
    processingType,
    wasteRecords,
    rowsCorrectedAfterDeadline,
    wasteBalanceRecords,
    meta,
    registration,
    classificationContext
  }
}

/**
 * Creates a summary logs validator function.
 *
 * @param {{
 *   logger: TypedLogger,
 *   summaryLogsRepository: SummaryLogsRepository,
 *   organisationReadRepository: OrganisationReadRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   reportsService: ReportsService,
 *   summaryLogExtractor: SummaryLogExtractor
 * }} params
 * @returns {(summaryLogId: SummaryLogId, minimumVersion: number) => Promise<SummaryLogVersion>}
 *   Validates the summary log once it reaches `minimumVersion`, the version
 *   of the write that queued its validation, and returns it as validation
 *   wrote it.
 */
export const createSummaryLogsValidator = ({
  logger,
  summaryLogsRepository,
  organisationReadRepository,
  summaryLogRowStatesRepository,
  ledgerRepository,
  reportsService,
  summaryLogExtractor
}) => {
  return async (summaryLogId, minimumVersion) => {
    const { version, summaryLog, loggingContext } = await startValidation({
      summaryLogId,
      minimumVersion,
      summaryLogsRepository,
      logger
    })

    const {
      issues,
      status,
      processingType,
      wasteRecords,
      rowsCorrectedAfterDeadline,
      wasteBalanceRecords,
      meta,
      registration,
      classificationContext
    } = await validateAndRecordMetrics({
      summaryLogId,
      summaryLog,
      loggingContext,
      logger,
      summaryLogExtractor,
      organisationReadRepository,
      summaryLogRowStatesRepository,
      ledgerRepository
    })

    const validated = await compareAndPersistResult({
      issues,
      status,
      summaryLogId,
      processingType,
      wasteBalanceRecords,
      wasteRecords,
      rowsCorrectedAfterDeadline,
      registration,
      classificationContext,
      meta,
      summaryLog,
      summaryLogsRepository,
      organisationReadRepository,
      summaryLogRowStatesRepository,
      ledgerRepository,
      version,
      reportsService,
      logger
    })

    logServerEvent(
      logger,
      `Summary log updated: ${loggingContext}, status=${status}`,
      LOGGING_EVENT_ACTIONS.PROCESS_SUCCESS
    )

    return validated
  }
}
