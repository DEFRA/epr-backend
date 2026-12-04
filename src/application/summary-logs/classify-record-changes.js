import { isDeepStrictEqual } from 'node:util'

import { projectSummaryLogRowState } from '#waste-records/application/project-summary-log-row-state.js'
import { RECORD_CHANGE } from './record-change.js'
import { recordKey } from '#domain/waste-records/model.js'

/** @import {ValidatedWasteRecord} from '#application/waste-records/transform-from-summary-log.js' */
/** @import {WasteRecordState} from '#waste-records/application/read-summary-log-row-states.js' */
/** @import {RecordChange} from './record-change.js' */
/** @import {RowClassificationContext} from '#waste-balances/domain/waste-balance-classification.js' */

/**
 * How a current-upload row changed against the latest submitted summary log,
 * derived by the same comparison the row-state write deduplicates on: project
 * the row through the identical pipeline and compare its content and reading
 * against the submitted row state for the same row identity.
 *
 * A row with no submitted state is added. A row whose projected data, link and
 * classification all equal the submitted state is unchanged — the write folds
 * it onto the existing document. Any difference in either is adjusted, exactly
 * as a differing projection writes a new state document. Anchoring to the latest
 * submitted state, rather than the last-written waste record, is what removes
 * the phantom adjustments a failed or raced earlier write otherwise produces.
 *
 * @param {{
 *   wasteRecords: ValidatedWasteRecord[],
 *   submittedRowStatesByKey: Map<string, WasteRecordState>,
 *   classificationContext: RowClassificationContext
 * }} params
 * @returns {Map<string, RecordChange>} record change keyed by `${type}:${rowId}`
 */
export const classifyRecordChanges = ({
  wasteRecords,
  submittedRowStatesByKey,
  classificationContext
}) => {
  const changes = new Map()

  for (const { record } of wasteRecords) {
    const key = recordKey(record.type, record.rowId)
    const submitted = submittedRowStatesByKey.get(key)

    if (!submitted) {
      changes.set(key, RECORD_CHANGE.ADDED)
      continue
    }

    const projected = projectSummaryLogRowState(record, classificationContext)

    const unchanged =
      isDeepStrictEqual(projected.data, submitted.data) &&
      isDeepStrictEqual(projected.link, submitted.link) &&
      isDeepStrictEqual(projected.classification, submitted.classification)

    changes.set(
      key,
      unchanged ? RECORD_CHANGE.UNCHANGED : RECORD_CHANGE.ADJUSTED
    )
  }

  return changes
}
