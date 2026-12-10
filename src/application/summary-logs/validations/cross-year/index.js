import { createValidationIssues } from '#common/validation/validation-issues.js'
import {
  isStillCorrectable,
  lastCorrectionDay
} from '#domain/summary-logs/correction-deadline.js'
import {
  compareEachColumn,
  PREVIOUS_YEAR_LINK_STATUS
} from '#domain/summary-logs/linked-row.js'
import { isHeaderDescriptionRow } from '#domain/summary-logs/markers.js'
import { toRowId } from '#domain/summary-logs/table-schemas/shared/row-id.schema.js'
import { isFilled } from '#domain/summary-logs/table-schemas/validation-pipeline.js'

import { buildHeaderToIndexMap, toRowObject } from '../data-syntax.js'
import { checkAgainstPreviousYearRow } from './rules/index.js'
import { linkedRowMissingRowId } from './linked-row-missing-row-id.js'
import { previousYearRowNotFound } from './previous-year-row-not-found.js'
import { rowHoldingEachLink } from './row-holding-the-link.js'

/** @import {Schema} from 'joi' */
/** @import {CalendarDate} from '#common/helpers/date-formatter.js' */
/** @import {ValidationIssue, ValidationIssuesCollector} from '#common/validation/validation-issues.js' */
/** @import {CellLocation, ParsedSummaryLog} from '#domain/summary-logs/extractor/port.js' */
/** @import {ColumnComparison, CompleteConditionMet} from '#domain/summary-logs/linked-row.js' */
/** @import {TableSchema, YearLinking} from '#domain/summary-logs/table-schemas/index.js' */
/** @import {SummaryLogValidationOptions} from '#domain/summary-logs/table-schemas/validation-pipeline.js' */
/** @import {FilledInRow, FoundPreviousYearLink, PreviousYearLink} from '../../fill-in-linked-rows.js' */
/** @import {RowThatCanHoldTheLink, PreviousSubmissionRows} from './row-holding-the-link.js' */

/** @typedef {Pick<TableSchema, 'rowIdField' | 'validationSchema' | 'linking' | 'wasteRecordType'>} CrossYearTableSchema */

/**
 * @typedef {{
 *   headerToIndexMap: Map<string, number>,
 *   rowObject: Record<string, unknown>,
 *   tableName: string,
 *   rowNumber: number,
 *   location: CellLocation
 * }} RowIssueLocation
 */

/** @typedef {{ rowNumber: number, rowObject: Record<string, unknown>, previousYearLink: PreviousYearLink }} RowWithPreviousYearRowId */

/** @typedef {{ table: string, row: number }} LinkedRowAt */

/**
 * @template {PreviousYearLink} Link
 * @typedef {{
 *   rowObject: Record<string, unknown>,
 *   rowId: string,
 *   previousYearLink: Link,
 *   linking: YearLinking,
 *   columnSchemas: ReadonlyMap<string, Schema>,
 *   options: SummaryLogValidationOptions,
 *   issueLocation: RowIssueLocation
 * }} LinkedRow
 */

/**
 * What every rule on a found link reads, worked out once per row.
 *
 * @typedef {LinkedRow<FoundPreviousYearLink> & {
 *   enteredValues: Readonly<Record<string, unknown>>,
 *   comparisonByColumn: ReadonlyMap<string, ColumnComparison>,
 *   completeConditionsMet: readonly CompleteConditionMet[],
 *   rowHoldingTheLink: RowThatCanHoldTheLink | undefined,
 *   correctionDeadline: { isStillCorrectable: boolean, lastCorrectionDay: CalendarDate }
 * }} ComparedLinkedRow
 */

/**
 * A table whose linked rows are being checked, with what each row's check
 * reads, worked out once per table.
 *
 * @typedef {{
 *   tableName: string,
 *   headers: readonly (string | null)[],
 *   location: CellLocation,
 *   headerToIndexMap: Map<string, number>,
 *   rowIdField: string,
 *   linking: YearLinking,
 *   columnSchemas: ReadonlyMap<string, Schema>,
 *   options: SummaryLogValidationOptions,
 *   rowHoldingTheLinkTo: ReadonlyMap<string, RowThatCanHoldTheLink>
 * }} TableBeingChecked
 */

/**
 * @param {CrossYearTableSchema['validationSchema']} validationSchema
 * @returns {Map<string, Schema>}
 */
const toColumnSchemas = (validationSchema) =>
  new Map(
    Object.keys(validationSchema.describe().keys).map((column) => [
      column,
      validationSchema.extract(column)
    ])
  )

/**
 * The rows that name a previous year's row, each with its values keyed by
 * header. The header description row is not one.
 *
 * @param {{
 *   rows: readonly FilledInRow[],
 *   headerToIndexMap: Map<string, number>,
 *   rowIdField: string
 * }} params
 * @returns {RowWithPreviousYearRowId[]}
 */
const rowsWithPreviousYearRowId = ({ rows, headerToIndexMap, rowIdField }) =>
  rows.flatMap(({ rowNumber, values, previousYearLink }) => {
    if (previousYearLink === undefined) {
      return []
    }
    const rowObject = toRowObject(headerToIndexMap, values)
    return isHeaderDescriptionRow(rowObject[rowIdField])
      ? []
      : [{ rowNumber, rowObject, previousYearLink }]
  })

/**
 * @param {LinkedRow<FoundPreviousYearLink>} linkedRow
 * @param {TableBeingChecked} table
 * @returns {ComparedLinkedRow}
 */
const comparedLinkedRow = (linkedRow, table) => {
  const { linking, columnSchemas, options } = table
  const { link, entered, previousYear } = linkedRow.previousYearLink
  return {
    ...linkedRow,
    enteredValues: toRowObject(table.headerToIndexMap, entered),
    comparisonByColumn: compareEachColumn({
      table,
      headers: table.headers,
      columnSchemas,
      enteredRow: entered,
      previousYearRow: previousYear
    }),
    completeConditionsMet: linking.completeConditionsMetBy(
      previousYear,
      link.year
    ),
    rowHoldingTheLink: table.rowHoldingTheLinkTo.get(link.rowId),
    correctionDeadline: {
      isStillCorrectable: isStillCorrectable(
        link.year,
        options,
        options.createdAt
      ),
      lastCorrectionDay: lastCorrectionDay(link.year, options)
    }
  }
}

/**
 * @param {RowWithPreviousYearRowId} row
 * @param {TableBeingChecked} table
 * @returns {readonly ValidationIssue[]}
 */
const checkLinkedRow = ({ rowNumber, rowObject, previousYearLink }, table) => {
  const { headerToIndexMap, tableName, location, rowIdField } = table
  const issueLocation = {
    headerToIndexMap,
    rowObject,
    tableName,
    rowNumber,
    location
  }
  const rowIdValue = rowObject[rowIdField]
  if (!isFilled(rowIdValue)) {
    return linkedRowMissingRowId({
      previousYearLink,
      rowIdField,
      issueLocation
    })
  }

  const linkedRow = {
    rowObject,
    rowId: toRowId(rowIdValue),
    linking: table.linking,
    columnSchemas: table.columnSchemas,
    options: table.options,
    issueLocation
  }
  return previousYearLink.status === PREVIOUS_YEAR_LINK_STATUS.FOUND
    ? checkAgainstPreviousYearRow(
        comparedLinkedRow({ ...linkedRow, previousYearLink }, table)
      )
    : previousYearRowNotFound({ ...linkedRow, previousYearLink })
}

/**
 * @param {{
 *   tableName: string,
 *   headers: (string | null)[],
 *   rows: readonly FilledInRow[],
 *   location: CellLocation,
 *   schema: CrossYearTableSchema,
 *   linking: YearLinking,
 *   options: SummaryLogValidationOptions,
 *   previousSubmission: PreviousSubmissionRows | null
 * }} params
 * @returns {ValidationIssue[]}
 */
const checkLinkedRows = ({
  tableName,
  headers,
  rows,
  location,
  schema,
  linking,
  options,
  previousSubmission
}) => {
  const headerToIndexMap = buildHeaderToIndexMap(headers)
  const linkedRows = rowsWithPreviousYearRowId({
    rows,
    headerToIndexMap,
    rowIdField: schema.rowIdField
  })
  /** @type {TableBeingChecked} */
  const table = {
    tableName,
    headers,
    location,
    headerToIndexMap,
    rowIdField: schema.rowIdField,
    linking,
    columnSchemas: toColumnSchemas(schema.validationSchema),
    options,
    rowHoldingTheLinkTo: rowHoldingEachLink({
      linkedRows,
      schema,
      previousSubmission
    })
  }
  return linkedRows.flatMap((row) => checkLinkedRow(row, table))
}

/**
 * The rules on a row that names a previous year's row (ADR-0060): that the
 * row exists, that it is still open, that no other row links it, and how
 * the linked row compares with it. The field schemas know only that a row
 * was filled in.
 *
 * @param {{
 *   parsed: ParsedSummaryLog,
 *   tableSchemas: Record<string, CrossYearTableSchema>,
 *   options: SummaryLogValidationOptions,
 *   previousSubmission: PreviousSubmissionRows | null
 * }} params
 * @returns {ValidationIssuesCollector}
 */
export const checkCrossYearRules = ({
  parsed,
  tableSchemas,
  options,
  previousSubmission
}) =>
  createValidationIssues(
    Object.entries(parsed.data).flatMap(
      ([tableName, { headers, rows, location }]) => {
        const schema = tableSchemas[tableName]
        const linking = schema?.linking
        return linking
          ? checkLinkedRows({
              tableName,
              headers,
              rows,
              location,
              schema,
              linking,
              options,
              previousSubmission
            })
          : []
      }
    )
  )

/**
 * Where each row that names a previous year's row sits, found or not.
 *
 * @param {{
 *   parsed: ParsedSummaryLog,
 *   tableSchemas: Record<string, Pick<CrossYearTableSchema, 'rowIdField' | 'linking'>>
 * }} params
 * @returns {LinkedRowAt[]}
 */
export const linkedRowsIn = ({ parsed, tableSchemas }) =>
  Object.entries(parsed.data).flatMap(([tableName, { headers, rows }]) => {
    const schema = tableSchemas[tableName]
    return schema?.linking
      ? rowsWithPreviousYearRowId({
          rows,
          headerToIndexMap: buildHeaderToIndexMap(headers),
          rowIdField: schema.rowIdField
        }).map(({ rowNumber }) => ({ table: tableName, row: rowNumber }))
      : []
  })
