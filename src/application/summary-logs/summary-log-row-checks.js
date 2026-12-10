import { createValidationIssues } from '#common/validation/validation-issues.js'
import { REGISTERED_ONLY_PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { ORS_VALIDATION_DISABLED } from '#domain/summary-logs/table-schemas/shared/classification-reason.js'
import { ROW_OUTCOME } from '#domain/summary-logs/table-schemas/validation-pipeline.js'
import { config } from '#root/config.js'
import { pickLedgerId } from '#waste-balances/repository/ledger-schema.js'
import { latestSubmittedSummaryLogRowStates } from '#waste-records/index.js'

import { fillInLinkedRows } from './fill-in-linked-rows.js'
import { transformAndValidateData } from './transform-and-validate-data.js'
import {
  checkCrossYearRules,
  linkedRowsIn
} from './validations/cross-year/index.js'
import { createDataSyntaxValidator } from './validations/data-syntax.js'

/** @import {ValidatedWasteRecord} from '#application/summary-logs/transform-from-summary-log.js' */
/** @import {ValidationIssuesCollector} from '#common/validation/validation-issues.js' */
/** @import {ParsedSummaryLog} from '#domain/summary-logs/extractor/port.js' */
/** @import {ClassificationContext} from '#domain/summary-logs/table-schemas/validation-pipeline.js' */
/** @import {SummaryLogValidationOptions} from '#domain/summary-logs/table-schemas/validation-pipeline.js' */
/** @import {RowClassificationContext} from '#waste-balances/domain/waste-balance-classification.js' */
/** @import {WasteBalanceLedgerRepository} from '#waste-balances/repository/ledger-port.js' */
/** @import {SummaryLogRowStatesRepository} from '#waste-records/index.js' */
/** @import {PreviousYearSubmission, SummaryLogContext} from './classification-context.js' */
/** @import {SubmittedSummaryLog} from './validate-issue-logging.js' */
/** @import {ExtractedMeta} from './validate.js' */
/** @import {LinkedRowAt} from './validations/cross-year/index.js' */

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

    /** @type {import('#domain/summary-logs/table-schemas/validation-pipeline.js').WasteBalanceClassificationResult | undefined} */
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
 * reached. `linkedRows` are the rows that name a previous year's row.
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
 * @returns {Promise<{ issues: ValidationIssuesCollector, wasteRecords: ValidatedWasteRecord[] | null, linkedRows: LinkedRowAt[] }>}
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
  const linkedRows = linkedRowsIn({ parsed: filledIn, tableSchemas })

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
    summaryLogRowStatesRepository
  })
  issues.merge(
    checkCrossYearRules({
      parsed: filledIn,
      tableSchemas,
      options,
      previousSubmission
    })
  )

  if (issues.isFatal()) {
    return { issues, wasteRecords: null, linkedRows }
  }

  const dataResult = transformAndValidateData({
    validatedData,
    tableSchemas,
    previousSubmission
  })
  markIgnoredByDateRange(dataResult.wasteRecords, classificationContext)
  issues.merge(dataResult.issues)

  return { issues, wasteRecords: dataResult.wasteRecords, linkedRows }
}
