import { createValidationIssues } from '#common/validation/validation-issues.js'
import { REGISTERED_ONLY_PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { ORS_VALIDATION_DISABLED } from '#summary-logs/domain/table-schemas/shared/classification-reason.js'
import { ROW_OUTCOME } from '#summary-logs/domain/table-schemas/validation-pipeline.js'
import { config } from '#root/config.js'
import {
  pickLedgerId,
  latestSubmittedSummaryLog
} from '#waste-balances/index.js'
import { latestSubmittedSummaryLogRowStates } from '#waste-records/index.js'

import { fillInLinkedRows } from './fill-in-linked-rows.js'
import { transformAndValidateData } from './transform-and-validate-data.js'
import { checkCrossYearRules } from './validations/cross-year/index.js'
import { createDataSyntaxValidator } from './validations/data-syntax.js'

/** @import {PreviousYearCorrectedRow} from '#summary-logs/domain/previous-year-corrections-after-deadline-schema.js' */
/** @import {ValidatedWasteRecord} from '#summary-logs/application/transform-from-summary-log.js' */
/** @import {ValidationIssuesCollector} from '#common/validation/validation-issues.js' */
/** @import {ParsedSummaryLog} from '#summary-logs/domain/extractor/port.js' */
/** @import {ClassificationContext} from '#summary-logs/domain/table-schemas/validation-pipeline.js' */
/** @import {SummaryLogValidationOptions} from '#summary-logs/domain/table-schemas/validation-pipeline.js' */
/** @import {RowClassificationContext} from '#waste-balances/index.js' */
/** @import {WasteBalanceLedgerRepository} from '#waste-balances/index.js' */
/** @import {SummaryLogRowStatesRepository} from '#waste-records/index.js' */
/** @import {PreviousYearSubmission, SummaryLogContext} from './classification-context.js' */
/** @import {SubmittedSummaryLog} from './validate-issue-logging.js' */
/** @import {ExtractedMeta} from './validate.js' */
/** @import {LinkedRowPosition} from './validations/cross-year/index.js' */

const markIgnoredByDateRange = (
  /** @type ValidatedWasteRecord[] */ wasteRecords,
  /** @type {RowClassificationContext} */ { tableSchemas, ...context }
) => {
  /** @type {ClassificationContext} */
  const orsValidationDisabled = context.previousYearAccreditation
    ? {
        ...context,
        overseasSites: ORS_VALIDATION_DISABLED,
        previousYearOverseasSites: ORS_VALIDATION_DISABLED
      }
    : { ...context, overseasSites: ORS_VALIDATION_DISABLED }

  for (const wasteRecord of wasteRecords) {
    const schema = tableSchemas[wasteRecord.tableName]

    /** @type {import('#summary-logs/domain/table-schemas/validation-pipeline.js').WasteBalanceClassificationResult | undefined} */
    const result = schema?.classifyForWasteBalance?.(
      wasteRecord.record.data,
      orsValidationDisabled
    )

    if (result?.outcome === ROW_OUTCOME.IGNORED) {
      wasteRecord.outcome = ROW_OUTCOME.IGNORED
    }
  }
}

/**
 * @param {SubmittedSummaryLog} summaryLog
 * @param {ExtractedMeta} meta
 * @returns {SummaryLogValidationOptions}
 */
const validationOptionsOf = (summaryLog, meta) => ({
  summaryLogYear: summaryLog.year,
  createdAt: new Date(summaryLog.createdAt),
  registeredOnly: REGISTERED_ONLY_PROCESSING_TYPES.has(meta.PROCESSING_TYPE),
  rejectsFutureDates: config.get('featureFlags.rejectFutureDates')
})

/**
 * The checks on the log's rows: fills in linked rows, then the data syntax,
 * cross-year and data business checks, stopping before the business checks
 * when an earlier one is fatal. `wasteRecords` is null when they were not
 * reached. `linkedRows` are the rows that name a previous year's row, and
 * `rowsCorrectedAfterDeadline` those that correct one after its correction
 * deadline.
 *
 * @param {{
 *   summaryLog: SubmittedSummaryLog,
 *   meta: ExtractedMeta,
 *   parsed: ParsedSummaryLog,
 *   classificationContext: SummaryLogContext,
 *   previousYearSubmission: PreviousYearSubmission | null,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository,
 *   ledgerRepository: WasteBalanceLedgerRepository
 * }} params
 * @returns {Promise<{ issues: ValidationIssuesCollector, wasteRecords: ValidatedWasteRecord[] | null, linkedRows: LinkedRowPosition[], rowsCorrectedAfterDeadline: PreviousYearCorrectedRow[] }>}
 */
export const summaryLogRowIssuesOf = async ({
  summaryLog,
  meta,
  parsed,
  classificationContext,
  previousYearSubmission,
  summaryLogRowStatesRepository,
  ledgerRepository
}) => {
  const issues = createValidationIssues()
  const { tableSchemas } = classificationContext
  const filledIn = await fillInLinkedRows({
    parsed,
    tableSchemas,
    previousYearSubmission,
    summaryLogRowStatesRepository
  })

  const options = validationOptionsOf(summaryLog, meta)
  // Data syntax validation returns validated data with issues attached to rows
  const { issues: dataSyntaxIssues, validatedData } = createDataSyntaxValidator(
    tableSchemas,
    options
  )(filledIn)
  issues.merge(dataSyntaxIssues)
  const previousSubmission = await latestSubmittedSummaryLogRowStates({
    ...pickLedgerId(summaryLog),
    ledgerRepository,
    latestSubmittedSummaryLog,
    summaryLogRowStatesRepository
  })
  const {
    issues: crossYearIssues,
    linkedRows,
    rowsCorrectedAfterDeadline
  } = checkCrossYearRules({
    parsed: filledIn,
    tableSchemas,
    options,
    previousSubmission
  })
  issues.merge(crossYearIssues)

  if (issues.isFatal()) {
    return {
      issues,
      wasteRecords: null,
      linkedRows,
      rowsCorrectedAfterDeadline
    }
  }

  const dataResult = transformAndValidateData({
    validatedData,
    tableSchemas,
    previousSubmission
  })
  markIgnoredByDateRange(dataResult.wasteRecords, classificationContext)
  issues.merge(dataResult.issues)

  return {
    issues,
    wasteRecords: dataResult.wasteRecords,
    linkedRows,
    rowsCorrectedAfterDeadline
  }
}
