import { transformFromSummaryLog } from '#application/waste-records/transform-from-summary-log.js'
import { validateDataBusiness } from './validations/data-business.js'

/** @import {ValidatedSummaryLog, ValidatedWasteRecord} from '#application/waste-records/transform-from-summary-log.js' */
/** @import {ValidationIssuesCollector} from '#common/validation/validation-issues.js' */
/** @import {TableSchemas} from '#domain/summary-logs/table-schemas/index.js' */
/** @import {PreviousSubmission} from '#waste-records/application/read-summary-log-row-states.js' */

/**
 * Transforms the upload's validated rows into waste records and runs data
 * business validation against the previous submission. The continuity baseline
 * is the latest submitted summary log's row-state membership.
 *
 * @param {{
 *   validatedData: ValidatedSummaryLog,
 *   tableSchemas: TableSchemas,
 *   previousSubmission: PreviousSubmission | null
 * }} params
 * @returns {{
 *   wasteRecords: ValidatedWasteRecord[],
 *   issues: ValidationIssuesCollector
 * }}
 */
export const transformAndValidateData = ({
  validatedData,
  tableSchemas,
  previousSubmission
}) => {
  /** @type {ValidatedWasteRecord[]} */
  const wasteRecords = transformFromSummaryLog(validatedData, tableSchemas)

  const issues = validateDataBusiness({
    wasteRecords,
    previousSubmission,
    tableSchemas
  })

  return { wasteRecords, issues }
}
