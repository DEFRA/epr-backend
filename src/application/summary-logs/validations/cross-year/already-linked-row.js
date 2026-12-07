import { PREVIOUS_YEAR_LINK_STATUS } from '#domain/summary-logs/linked-row.js'
import { toRowId } from '#domain/summary-logs/table-schemas/shared/row-id.schema.js'
import { isFilled } from '#domain/summary-logs/table-schemas/validation-pipeline.js'

/** @import {TableSchema} from '#domain/summary-logs/table-schemas/index.js' */
/** @import {WasteRecordState} from '#waste-records/application/read-summary-log-row-states.js' */
/** @import {PreviousYearLink} from '../../fill-in-linked-rows.js' */

/** @typedef {{ wasteRecordStates: Pick<WasteRecordState, 'wasteRecordType' | 'rowId' | 'link'>[] }} PreviousSubmissionRows */

/** @typedef {{ rowNumber: number, rowObject: Record<string, unknown>, previousYearLink: PreviousYearLink }} LinkedTableRow */

/** @typedef {{ previousYearRowId: string, rowNumber: number, rowId: string }} LinkingRow */

/**
 * @param {LinkedTableRow[]} linkedRows
 * @param {Pick<TableSchema, 'rowIdField' | 'validationSchema'>} schema
 * @returns {LinkingRow[]}
 */
const rowsThatCanKeepTheLink = (
  linkedRows,
  { rowIdField, validationSchema }
) => {
  const rowIdSchema = validationSchema.extract(rowIdField)
  return linkedRows.flatMap(({ rowNumber, rowObject, previousYearLink }) => {
    const rowIdValue = rowObject[rowIdField]
    const canKeepTheLink =
      previousYearLink.status === PREVIOUS_YEAR_LINK_STATUS.FOUND &&
      isFilled(rowIdValue) &&
      rowIdSchema.validate(rowIdValue).error === undefined
    if (!canKeepTheLink) {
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
}

/**
 * @param {{
 *   linkedRows: LinkedTableRow[],
 *   schema: Pick<TableSchema, 'rowIdField' | 'validationSchema' | 'wasteRecordType'>,
 *   previousSubmission: PreviousSubmissionRows | null
 * }} table
 * @returns {(previousYearRowId: string) => LinkingRow | undefined}
 */
export const createAlreadyLinkedRowOf = ({
  linkedRows,
  schema,
  previousSubmission
}) => {
  const rowsLinkingTo = Map.groupBy(
    rowsThatCanKeepTheLink(linkedRows, schema),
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
    const rowsLinking = rowsLinkingTo.get(previousYearRowId) ?? []
    const lastLinkedRowId = rowIdLinkedAtLastSubmission.get(previousYearRowId)
    return (
      rowsLinking.find(({ rowId }) => rowId === lastLinkedRowId) ??
      rowsLinking[0]
    )
  }
}
