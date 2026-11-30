import { classifyWasteRecord } from '#waste-balances/application/target-amount.js'
import { coerceTonnagesForStorage } from './coerce-tonnages-for-storage.js'

/**
 * @import {RowClassificationContext} from '#waste-balances/domain/waste-balance-classification.js'
 * @import {WasteRecord} from '#domain/waste-records/model.js'
 * @import { SummaryLogRowStateEntry } from '#waste-records/repository/schema.js'
 */

/**
 * Collapse negative zero to positive zero. `-0` and `+0` are distinct under
 * `Object.is` (and therefore `util.isDeepStrictEqual`), yet MongoDB does not
 * preserve `-0`: a persisted `-0` reads back as `+0`. A projected `-0` would
 * thus never deep-equal its stored copy, producing an endless phantom
 * "adjustment" when an identical row is resubmitted.
 *
 * @param {number} value
 * @returns {number}
 */
const normaliseNegativeZero = (value) => (value === 0 ? 0 : value)

/**
 * Project a waste record into its committed row state: classify it for the
 * waste balance and coerce the stored tonnages to two decimal places. These are
 * properties of the row-state value itself, so they
 * live here in the projection rather than at each write site — every path that
 * persists a row state goes through this seam and inherits the shape.
 * `processingType` names the template the row reports under
 * rather than describing the load, so it is hoisted to a top-level field
 * alongside the record rather than kept inside the raw `data`; the redundant
 * `ROW_ID` copy is dropped in favour of the top-level
 * `rowId`. The balance path keeps
 * `classifyWasteRecord` directly and stays at full precision, which the
 * cross-field reconciliation arithmetic requires.
 *
 * @param {WasteRecord} record
 * @param {RowClassificationContext} classificationContext
 * @returns {SummaryLogRowStateEntry}
 */
export const projectSummaryLogRowState = (record, classificationContext) => {
  const classified = classifyWasteRecord(record, classificationContext)
  const { ROW_ID: _ROW_ID, processingType, ...data } = classified.data
  return {
    ...classified,
    processingType,
    ...(record.link && { link: record.link }),
    classification: {
      ...classified.classification,
      transactionAmount: normaliseNegativeZero(
        classified.classification.transactionAmount
      )
    },
    data: coerceTonnagesForStorage(data)
  }
}
