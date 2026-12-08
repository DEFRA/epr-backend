import { roundToTwoDecimalPlaces } from '#common/helpers/decimal-utils.js'

import { isEprMarker } from './markers.js'
import { STORED_TONNAGE_FIELDS } from './stored-tonnage-fields.js'
import { isAnswered, isNo, isYes } from './table-schemas/shared/answers.js'
import { YES_NO_VALUES } from './table-schemas/shared/joi-messages.js'

/** @import {Schema} from 'joi' */
/** @import {TableSchema, YearLinking} from './table-schemas/index.js' */

/**
 * Whether a row's Previous year Row ID names a row in the previous year's
 * submission (ADR-0060).
 */
export const PREVIOUS_YEAR_LINK_STATUS = Object.freeze(
  /** @type {const} */ ({
    FOUND: 'FOUND',
    NOT_FOUND: 'NOT_FOUND'
  })
)

/** @typedef {typeof PREVIOUS_YEAR_LINK_STATUS[keyof typeof PREVIOUS_YEAR_LINK_STATUS]} PreviousYearLinkStatus */

/**
 * The conditions under which a previous year's row is complete, so no later
 * row can link to it. Each table that links years adds the ways its loads
 * finish.
 */
export const COMPLETE_CONDITION = Object.freeze(
  /** @type {const} */ ({
    RECEIVED_BY_OSR: 'RECEIVED_BY_OSR',
    REPATRIATED: 'REPATRIATED'
  })
)

/** @typedef {typeof COMPLETE_CONDITION[keyof typeof COMPLETE_CONDITION]} CompleteCondition */

/**
 * A complete condition the previous year's row meets, and the linked row's
 * cell its error is reported on.
 *
 * @template {string} [Field=string]
 * @typedef {{ condition: CompleteCondition, reportedOn: Field }} CompleteConditionMet
 */

/**
 * Columns the previous year's row must have once any of `whenAnyOf` is
 * answered; always, with no `whenAnyOf`.
 *
 * @typedef {{ whenAnyOf?: readonly string[], require: readonly string[] }} RequiredOnPreviousYearRow
 */

/**
 * The required columns the previous year's row leaves blank, in the order the
 * table lists them.
 *
 * @param {Record<string, unknown>} previousYearRow
 * @param {readonly RequiredOnPreviousYearRow[]} requiredOnPreviousYearRow
 * @returns {readonly string[]}
 */
export const columnsMissingOnPreviousYearRow = (
  previousYearRow,
  requiredOnPreviousYearRow
) => {
  const required = new Set(
    requiredOnPreviousYearRow
      .filter(
        ({ whenAnyOf }) =>
          whenAnyOf === undefined ||
          whenAnyOf.some((column) => isAnswered(previousYearRow[column]))
      )
      .flatMap(({ require }) => require)
  )
  return [...required].filter((column) => !isAnswered(previousYearRow[column]))
}

/**
 * How a linked row's column compares with the previous year's row. INHERITED:
 * the linked row left it blank. ADDED: only the linked row has it.
 */
export const PREVIOUS_YEAR_COMPARISON = Object.freeze(
  /** @type {const} */ ({
    SAME: 'SAME',
    INHERITED: 'INHERITED',
    ADDED: 'ADDED',
    CHANGED: 'CHANGED'
  })
)

/** @typedef {typeof PREVIOUS_YEAR_COMPARISON[keyof typeof PREVIOUS_YEAR_COMPARISON]} PreviousYearComparison */

/**
 * Which rule checks a linked row's column: a value only the linked row has, or
 * one it may give differently, must not be in an earlier year that is still
 * open; a value only the linked row has in a column that belongs on the
 * previous year's row is missing there; a refusal or stop of a load the
 * previous year's row has as exported is recorded on that row; any other change
 * is a different value.
 */
export const LINKED_COLUMN_CHECK = Object.freeze(
  /** @type {const} */ ({
    NONE: 'NONE',
    EARLIER_YEAR_DATE: 'EARLIER_YEAR_DATE',
    VALUE_DIFFERS: 'VALUE_DIFFERS',
    MISSING_ON_PREVIOUS_YEAR_ROW: 'MISSING_ON_PREVIOUS_YEAR_ROW',
    REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW:
      'REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW'
  })
)

/** @typedef {typeof LINKED_COLUMN_CHECK[keyof typeof LINKED_COLUMN_CHECK]} LinkedColumnCheck */

/**
 * `entered` and `previousYear` are as the column schema reads them, without
 * surrounding spaces; null when blank. A refusal or stop recorded on the
 * previous year's row carries that row's date of export.
 *
 * @typedef {{
 *   comparison: PreviousYearComparison,
 *   entered: unknown,
 *   previousYear: unknown
 * } & (
 *   | { check: ComparedColumnCheck }
 *   | { check: typeof LINKED_COLUMN_CHECK.REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW, previousYearDateOfExport: string }
 * )} ColumnComparison
 */

/**
 * @typedef {Pick<TableSchema, 'rowIdField'> & {
 *   linking: Pick<YearLinking, 'previousYearRowIdField'>
 * }} LinkingTable
 */

/**
 * @typedef {Pick<TableSchema, 'rowIdField'> & {
 *   linking: Pick<
 *     YearLinking,
 *     | 'previousYearRowIdField'
 *     | 'prefilledOnLinkedRow'
 *     | 'mayDifferBeforeCorrectionDeadline'
 *     | 'answeredLaterOnLinkedRow'
 *     | 'dateOfExportField'
 *     | 'belongsOnPreviousYearRow'
 *   >
 * }} ComparedTable
 */

/**
 * @typedef {{
 *   columnSchema: Schema | undefined,
 *   isRounded: boolean,
 *   isYesNo: boolean
 * }} ComparedColumn
 */

const STORED_TONNAGE_COLUMNS = new Set(STORED_TONNAGE_FIELDS)

/**
 * Whether fill-in takes the column from the previous year's row: a named data
 * column other than the row's own Row ID and its Previous year Row ID.
 *
 * @param {string | null} header
 * @param {LinkingTable} table
 * @returns {header is string}
 */
export const isFilledInColumn = (header, { rowIdField, linking }) =>
  header !== null &&
  !isEprMarker(header) &&
  header !== rowIdField &&
  header !== linking.previousYearRowIdField

/**
 * @param {unknown} cellValue
 * @returns {unknown}
 */
const textOf = (cellValue) =>
  typeof cellValue === 'number' ? String(cellValue) : cellValue

/**
 * @param {string} answer
 * @returns {string}
 */
const yesNoOf = (answer) => {
  if (isYes(answer)) {
    return YES_NO_VALUES.YES
  }
  return isNo(answer) ? YES_NO_VALUES.NO : answer
}

/**
 * What a linked row's cell holds, as uploaded; null when it is blank or still
 * holds the template's prefill. A formula's result counts as entered.
 *
 * @param {Pick<YearLinking, 'prefilledOnLinkedRow'>} linking
 * @param {string} header
 * @param {unknown} cellValue
 * @returns {unknown}
 */
export const enteredOnLinkedRow = (linking, header, cellValue) =>
  isAnswered(cellValue) && cellValue !== linking.prefilledOnLinkedRow[header]
    ? cellValue
    : null

/**
 * @param {ComparedColumn} column
 * @param {unknown} cellValue
 * @returns {unknown}
 */
const comparableValueOf = ({ columnSchema, isRounded, isYesNo }, cellValue) => {
  if (!isAnswered(cellValue)) {
    return null
  }
  // A column with no value rule is compared as text: a number cell matches a text cell
  const read =
    columnSchema === undefined
      ? textOf(cellValue)
      : columnSchema.validate(cellValue).value
  if (typeof read === 'string') {
    // As classification reads them: the accredited table stores them as typed
    return isYesNo ? yesNoOf(read.trim()) : read.trim()
  }
  // Stored tonnages are held to two decimal places (coerceTonnagesForStorage)
  return isRounded && typeof read === 'number'
    ? roundToTwoDecimalPlaces(read)
    : read
}

/**
 * @param {{ entered: unknown, previousYear: unknown }} values
 * @returns {PreviousYearComparison}
 */
const comparisonOf = ({ entered, previousYear }) => {
  if (entered === null) {
    return PREVIOUS_YEAR_COMPARISON.INHERITED
  }
  if (previousYear === null) {
    return PREVIOUS_YEAR_COMPARISON.ADDED
  }
  return entered === previousYear
    ? PREVIOUS_YEAR_COMPARISON.SAME
    : PREVIOUS_YEAR_COMPARISON.CHANGED
}

/**
 * @typedef {{ mayDiffer: boolean, belongsOnPreviousYearRow: boolean }} CheckedColumn
 */

/**
 * @typedef {Exclude<LinkedColumnCheck, typeof LINKED_COLUMN_CHECK.REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW>} ComparedColumnCheck
 */

/** @type {Readonly<Record<PreviousYearComparison, (column: CheckedColumn) => ComparedColumnCheck>>} */
const CHECK_BY_COMPARISON = Object.freeze({
  [PREVIOUS_YEAR_COMPARISON.SAME]: () => LINKED_COLUMN_CHECK.NONE,
  [PREVIOUS_YEAR_COMPARISON.INHERITED]: () => LINKED_COLUMN_CHECK.NONE,
  [PREVIOUS_YEAR_COMPARISON.ADDED]: ({ belongsOnPreviousYearRow }) =>
    belongsOnPreviousYearRow
      ? LINKED_COLUMN_CHECK.MISSING_ON_PREVIOUS_YEAR_ROW
      : LINKED_COLUMN_CHECK.EARLIER_YEAR_DATE,
  [PREVIOUS_YEAR_COMPARISON.CHANGED]: ({ mayDiffer }) =>
    mayDiffer
      ? LINKED_COLUMN_CHECK.EARLIER_YEAR_DATE
      : LINKED_COLUMN_CHECK.VALUE_DIFFERS
})

/**
 * Whether the linked row may give the column differently while the previous
 * year can still be corrected.
 *
 * @param {ComparedTable['linking']} linking
 * @param {string} header
 * @param {unknown} previousYear
 * @returns {boolean}
 */
const mayLinkedRowDiffer = (linking, header, previousYear) =>
  linking.mayDifferBeforeCorrectionDeadline.includes(header) ||
  (linking.answeredLaterOnLinkedRow.includes(header) &&
    previousYear === YES_NO_VALUES.NO)

/**
 * @typedef {{
 *   comparison: PreviousYearComparison,
 *   entered: unknown,
 *   previousYear: unknown
 * }} ComparedValues
 */

/**
 * The date the previous year's row has the load as exported on, when the
 * linked row keeps it; null otherwise. A linked row that gives another date is
 * checked as a different value first.
 *
 * @param {ComparedTable['linking']} linking
 * @param {ReadonlyMap<string, ComparedValues>} compared
 * @returns {string | null}
 */
const previousYearDateOfExportOf = ({ dateOfExportField }, compared) => {
  const dateOfExport =
    dateOfExportField === undefined
      ? undefined
      : compared.get(dateOfExportField)
  return typeof dateOfExport?.previousYear === 'string' &&
    (dateOfExport.comparison === PREVIOUS_YEAR_COMPARISON.SAME ||
      dateOfExport.comparison === PREVIOUS_YEAR_COMPARISON.INHERITED)
    ? dateOfExport.previousYear
    : null
}

/**
 * Refused and stopped tonnage is reported by the date of export, so a load the
 * previous year's row has as exported is refused or stopped on that row.
 *
 * @param {ComparedTable['linking']} linking
 * @param {string} header
 * @param {ComparedValues} values
 * @returns {boolean}
 */
const isRefusedOrStoppedOnLinkedRowOnly = (
  linking,
  header,
  { entered, previousYear }
) =>
  linking.answeredLaterOnLinkedRow.includes(header) &&
  entered === YES_NO_VALUES.YES &&
  previousYear !== YES_NO_VALUES.YES

/**
 * @param {ComparedTable['linking']} linking
 * @param {string} header
 * @param {ComparedValues} values
 * @param {string | null} previousYearDateOfExport
 * @returns {ColumnComparison}
 */
const columnComparisonOf = (
  linking,
  header,
  values,
  previousYearDateOfExport
) => {
  if (
    previousYearDateOfExport !== null &&
    isRefusedOrStoppedOnLinkedRowOnly(linking, header, values)
  ) {
    return {
      ...values,
      check: LINKED_COLUMN_CHECK.REFUSED_OR_STOPPED_ON_PREVIOUS_YEAR_ROW,
      previousYearDateOfExport
    }
  }
  const check = CHECK_BY_COMPARISON[values.comparison]({
    mayDiffer: mayLinkedRowDiffer(linking, header, values.previousYear),
    belongsOnPreviousYearRow: linking.belongsOnPreviousYearRow.includes(header)
  })
  return { ...values, check }
}

/**
 * How each filled-in column of a linked row, as entered, compares with the
 * previous year's row, and which rule checks it. A value the template fills in
 * on a linked row reads as blank there; in the previous year's row it is an
 * answer. Stored tonnages are compared to two decimal places.
 *
 * @param {{
 *   table: ComparedTable,
 *   headers: readonly (string | null)[],
 *   columnSchemas: ReadonlyMap<string, Schema>,
 *   enteredRow: readonly unknown[],
 *   previousYearRow: Record<string, unknown>
 * }} params
 * @returns {ReadonlyMap<string, ColumnComparison>}
 */
export const compareEachColumn = ({
  table,
  headers,
  columnSchemas,
  enteredRow,
  previousYearRow
}) => {
  const { linking } = table
  /** @type {ReadonlyMap<string, ComparedValues>} */
  const compared = new Map(
    headers.flatMap((header, index) => {
      if (!isFilledInColumn(header, table)) {
        return []
      }
      const column = {
        columnSchema: columnSchemas.get(header),
        isRounded: STORED_TONNAGE_COLUMNS.has(header),
        isYesNo: linking.answeredLaterOnLinkedRow.includes(header)
      }
      const values = {
        entered: comparableValueOf(
          column,
          enteredOnLinkedRow(linking, header, enteredRow[index])
        ),
        previousYear: comparableValueOf(column, previousYearRow[header])
      }
      return [
        /** @type {[string, ComparedValues]} */ ([
          header,
          { comparison: comparisonOf(values), ...values }
        ])
      ]
    })
  )
  const previousYearDateOfExport = previousYearDateOfExportOf(linking, compared)
  return new Map(
    [...compared].map(([header, values]) => [
      header,
      columnComparisonOf(linking, header, values, previousYearDateOfExport)
    ])
  )
}
