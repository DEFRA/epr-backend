import { PREVIOUS_YEAR_LINK_STATUS } from '#domain/summary-logs/linked-row.js'
import { toRowId } from '#domain/summary-logs/table-schemas/shared/row-id.schema.js'
import { isFilled } from '#domain/summary-logs/table-schemas/validation-pipeline.js'

/** @import {TableSchema} from '#domain/summary-logs/table-schemas/index.js' */
/** @import {WasteRecordState} from '#waste-records/application/read-summary-log-row-states.js' */
/** @import {RowWithPreviousYearRowId} from './index.js' */

/** @typedef {{ wasteRecordStates: Pick<WasteRecordState, 'wasteRecordType' | 'rowId' | 'link'>[] }} PreviousSubmissionRows */

/** @typedef {{ previousYearRowId: string, rowNumber: number, rowId: string }} RowThatCanHoldTheLink */

/**
 * @param {readonly RowWithPreviousYearRowId[]} linkedRows
 * @param {Pick<TableSchema, 'rowIdField' | 'validationSchema'>} schema
 * @returns {RowThatCanHoldTheLink[]}
 */
const rowsThatCanHoldTheLink = (
  linkedRows,
  { rowIdField, validationSchema }
) => {
  const rowIdSchema = validationSchema.extract(rowIdField)
  return linkedRows.flatMap(({ rowNumber, rowObject, previousYearLink }) => {
    const rowIdValue = rowObject[rowIdField]
    const canHoldTheLink =
      previousYearLink.status === PREVIOUS_YEAR_LINK_STATUS.FOUND &&
      isFilled(rowIdValue) &&
      rowIdSchema.validate(rowIdValue).error === undefined
    if (!canHoldTheLink) {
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
 * For each previous year's row the upload links, the row that holds the link:
 * the row that linked it at the last submission, if the upload still has it,
 * else the first row in the upload that links it.
 *
 * @param {{
 *   linkedRows: readonly RowWithPreviousYearRowId[],
 *   schema: Pick<TableSchema, 'rowIdField' | 'validationSchema' | 'wasteRecordType'>,
 *   previousSubmission: PreviousSubmissionRows | null
 * }} table
 * @returns {ReadonlyMap<string, RowThatCanHoldTheLink>}
 */
export const rowHoldingEachLink = ({
  linkedRows,
  schema,
  previousSubmission
}) => {
  const rowIdLinkedAtLastSubmission = new Map(
    (previousSubmission?.wasteRecordStates ?? [])
      .filter(
        ({ wasteRecordType }) => wasteRecordType === schema.wasteRecordType
      )
      .flatMap(({ link, rowId }) => (link ? [[link.rowId, rowId]] : []))
  )
  const rowsLinkingTo = Map.groupBy(
    rowsThatCanHoldTheLink(linkedRows, schema),
    ({ previousYearRowId }) => previousYearRowId
  )
  return new Map(
    [...rowsLinkingTo].map(([previousYearRowId, rowsLinking]) => {
      const lastLinkedRowId = rowIdLinkedAtLastSubmission.get(previousYearRowId)
      return [
        previousYearRowId,
        rowsLinking.find(({ rowId }) => rowId === lastLinkedRowId) ??
          rowsLinking[0]
      ]
    })
  )
}
