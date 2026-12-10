import { canonicalise, normaliseText } from './reported-data-equivalence.js'

/**
 * @import { WasteRecordState } from '#waste-records/application/read-summary-log-row-states.js'
 *
 * @typedef {Pick<WasteRecordState, 'rowId' | 'wasteRecordType' | 'data'>} ComparableRow
 *
 * A report field's counted source: the row fields that feed it and how its
 * values compare (`text` ignores capitals and spacing). `read` combines the
 * row fields into the value the report holds.
 * @typedef {{
 *   rowFields: string[],
 *   kind: 'text' | 'exact',
 *   read?: (data: Record<string, any>) => unknown
 * }} CountedField
 *
 * How one report section places rows and which of their fields count.
 * @typedef {{
 *   dateField: string,
 *   isDatedInPeriod: (row: ComparableRow) => boolean,
 *   countsInReport: (row: ComparableRow) => boolean,
 *   reportFields: string[],
 *   countedFields: CountedField[]
 * }} SectionRules
 *
 * @typedef {'added' | 'removed' | 'movedIn' | 'movedOut' | 'changed'} RowChange
 * @typedef {{ field: string, before: unknown, after: unknown }} FieldChange
 * @typedef {{ rowId: string, wasteRecordType: string, change: RowChange, fields: FieldChange[] }} RowDifference
 */

/** @param {unknown} value */
const orNull = (value) => value ?? null

/**
 * @param {CountedField} counted
 * @param {Record<string, any>} data
 */
const reportedValue = ({ rowFields, kind, read }, data) => {
  const value = read ? read(data) : data[rowFields[0]]
  return kind === 'text' ? normaliseText(orNull(value)) : orNull(value)
}

/**
 * @param {CountedField['kind']} kind
 * @param {unknown} value
 */
const comparable = (kind, value) =>
  canonicalise(kind === 'text' ? normaliseText(orNull(value)) : orNull(value))

/**
 * The row fields of the counted fields whose reported value differs.
 *
 * @param {CountedField[]} countedFields
 * @param {Record<string, any>} before
 * @param {Record<string, any>} after
 * @returns {FieldChange[]}
 */
const differingFields = (countedFields, before, after) =>
  uniqueFields(
    countedFields
      .filter(
        (counted) =>
          canonicalise(reportedValue(counted, before)) !==
          canonicalise(reportedValue(counted, after))
      )
      .flatMap(({ rowFields, kind }) =>
        rowFields
          .filter(
            (field) =>
              comparable(kind, before[field]) !== comparable(kind, after[field])
          )
          .map((field) => fieldChange(field, before, after))
      )
  )

/**
 * A row field can feed several report fields, but is listed once.
 *
 * @param {FieldChange[]} changes
 * @returns {FieldChange[]}
 */
const uniqueFields = (changes) => [
  ...new Map(changes.map((change) => [change.field, change])).values()
]

/**
 * @param {string} field
 * @param {Record<string, any>} before
 * @param {Record<string, any>} after
 * @returns {FieldChange}
 */
const fieldChange = (field, before, after) => ({
  field,
  before: orNull(before[field]),
  after: orNull(after[field])
})

/**
 * @param {CountedField[]} countedFields
 * @returns {string[]}
 */
const allRowFields = (countedFields) => [
  ...new Set(countedFields.flatMap(({ rowFields }) => rowFields))
]

/** @param {string} a @param {string} b */
const byRowId = (a, b) =>
  Number.isNaN(Number(a)) || Number.isNaN(Number(b))
    ? a.localeCompare(b)
    : Number(a) - Number(b)

/** @param {ComparableRow[]} rows */
const indexRows = (rows) =>
  new Map(rows.map((row) => [`${row.wasteRecordType}:${row.rowId}`, row]))

/**
 * @param {SectionRules} rules
 * @param {ComparableRow | undefined} before
 * @param {ComparableRow | undefined} after
 * @returns {Omit<RowDifference, 'rowId' | 'wasteRecordType'> | null}
 */
const differenceOf = (rules, before, after) => {
  const { dateField, countedFields } = rules
  const inReport = (/** @type {ComparableRow | undefined} */ row) =>
    row !== undefined && rules.isDatedInPeriod(row) && rules.countsInReport(row)

  if (!inReport(before) && !inReport(after)) {
    return null
  }
  if (before === undefined || after === undefined) {
    const present = /** @type {ComparableRow} */ (before ?? after)
    const absent = {}
    return {
      change: before === undefined ? 'added' : 'removed',
      fields: allRowFields(countedFields).map((field) =>
        before === undefined
          ? fieldChange(field, absent, present.data)
          : fieldChange(field, present.data, absent)
      )
    }
  }

  const fields = differingFields(countedFields, before.data, after.data)
  const moved = rules.isDatedInPeriod(before) !== rules.isDatedInPeriod(after)
  if (moved) {
    return {
      change: rules.isDatedInPeriod(after) ? 'movedIn' : 'movedOut',
      fields: [fieldChange(dateField, before.data, after.data), ...fields]
    }
  }
  return fields.length === 0 ? null : { change: 'changed', fields }
}

/**
 * The rows of one report section whose counted data differs between two
 * submissions, a row being compared when it is in the report on either side.
 * Ordered by row id.
 *
 * @param {SectionRules} rules
 * @param {ComparableRow[]} beforeRows
 * @param {ComparableRow[]} afterRows
 * @returns {RowDifference[]}
 */
export const compareSectionRows = (rules, beforeRows, afterRows) => {
  const before = indexRows(beforeRows)
  const after = indexRows(afterRows)

  return [...new Set([...before.keys(), ...after.keys()])]
    .flatMap((key) => {
      const [beforeRow, afterRow] = [before.get(key), after.get(key)]
      const difference = differenceOf(rules, beforeRow, afterRow)
      const { rowId, wasteRecordType } = /** @type {ComparableRow} */ (
        beforeRow ?? afterRow
      )
      return difference ? [{ rowId, wasteRecordType, ...difference }] : []
    })
    .sort((a, b) => byRowId(a.rowId, b.rowId))
}
