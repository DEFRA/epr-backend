import { PREVIOUS_YEAR_LINK_STATUS } from '#domain/summary-logs/linked-row.js'
import { isHeaderDescriptionRow } from '#domain/summary-logs/markers.js'
import { toRowId } from '#domain/summary-logs/table-schemas/shared/row-id.schema.js'
import { isFilled } from '#domain/summary-logs/table-schemas/validation-pipeline.js'

/** @import {TableSchema} from '#domain/summary-logs/table-schemas/index.js' */
/** @import {WasteRecordState} from '#waste-records/application/read-summary-log-row-states.js' */
/** @import {FilledInRow} from '../../fill-in-linked-rows.js' */

/** @typedef {{ wasteRecordStates: Pick<WasteRecordState, 'wasteRecordType' | 'rowId' | 'link'>[] }} PreviousSubmissionRows */

/** @typedef {{ previousYearRowId: string, rowNumber: number, rowId: string }} LinkingRow */

/**
 * @param {FilledInRow[]} rows
 * @param {number} rowIdIndex
 * @returns {LinkingRow[]}
 */
const rowsThatCanBeLinked = (rows, rowIdIndex) =>
  rows.flatMap(({ rowNumber, values, previousYearLink }) => {
    const rowIdValue = values[rowIdIndex]
    const canBeLinked =
      previousYearLink?.status === PREVIOUS_YEAR_LINK_STATUS.FOUND &&
      isFilled(rowIdValue) &&
      !isHeaderDescriptionRow(rowIdValue)
    if (!canBeLinked) {
      return []
    }
    return [
      {
        previousYearRowId: previousYearLink.link.rowId,
        rowNumber,
        rowId: toRowId(rowIdValue)
      }
    ]
  })

/**
 * When several rows link the same previous-year row, the row that linked it
 * in the last submission keeps the link. If none did, the first row in the
 * sheet keeps it.
 *
 * @param {{
 *   rows: FilledInRow[],
 *   headers: Array<string | null>,
 *   schema: Pick<TableSchema, 'rowIdField' | 'wasteRecordType'>,
 *   previousSubmission: PreviousSubmissionRows | null
 * }} table
 * @returns {(previousYearRowId: string) => LinkingRow}
 */
export const createAlreadyLinkedRowOf = ({
  rows,
  headers,
  schema,
  previousSubmission
}) => {
  const rowsLinkingTo = Map.groupBy(
    rowsThatCanBeLinked(rows, headers.indexOf(schema.rowIdField)),
    ({ previousYearRowId }) => previousYearRowId
  )
  const rowIdLinkedAtLastSubmission = new Map(
    (previousSubmission?.wasteRecordStates ?? [])
      .filter(
        ({ wasteRecordType }) => wasteRecordType === schema.wasteRecordType
      )
      .flatMap(({ link, rowId }) => (link ? [[link.rowId, rowId]] : []))
  )

  return (previousYearRowId) => {
    // Only called for a row that can be linked, so that row is always in the list.
    const rowsLinking = /** @type {LinkingRow[]} */ (
      rowsLinkingTo.get(previousYearRowId)
    )
    const lastLinkedRowId = rowIdLinkedAtLastSubmission.get(previousYearRowId)
    return (
      rowsLinking.find(({ rowId }) => rowId === lastLinkedRowId) ??
      rowsLinking[0]
    )
  }
}
