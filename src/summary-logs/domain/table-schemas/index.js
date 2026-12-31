import { toYear } from '#common/helpers/dates/year.js'
import { PROCESSING_TYPES } from '../meta-fields.js'
import { templateYear } from '../template-year.js'
import { EXPORTER_TEMPLATES } from './exporter/index.js'
import { EXPORTER_REGISTERED_ONLY_TEMPLATES } from './exporter-registered-only/index.js'
import { REPROCESSOR_INPUT_TEMPLATES } from './reprocessor-input/index.js'
import { REPROCESSOR_OUTPUT_TEMPLATES } from './reprocessor-output/index.js'
import { REPROCESSOR_REGISTERED_ONLY_TEMPLATES } from './reprocessor-registered-only/index.js'

/** @import {Year} from '#common/helpers/dates/year.js' */
/** @import {CompleteConditionMet, RequiredOnPreviousYearRow} from '../linked-row.js' */
/** @import {ProcessingType} from '../meta-fields.js' */

/** @import {ClassifyForWasteBalance} from '#summary-logs/domain/table-schemas/validation-pipeline.js' */
/** @typedef {import('joi').ObjectSchema} JoiObjectSchema */
/** @import {WasteRecordType} from '#waste-records/index.js' */
/**
 * How a table's rows link to the previous year's (ADR-0060).
 *
 * @typedef {Object} YearLinking
 * @property {string} previousYearRowIdField - Field naming the previous year's row a row is linked to
 * @property {LinkedTable} previousYearTable - The previous year's table whose rows a row links to
 * @property {readonly string[]} suppliableOnLinkedRow - The columns a linked row may supply; it takes every other column from the previous year's row
 * @property {readonly string[]} mayDifferBeforeCorrectionDeadline - The columns a linked row may give differently from the previous year's row while that year can still be corrected
 * @property {readonly string[]} answeredLaterOnLinkedRow - Yes/No columns whose previous year "No" means not yet, so a linked row may answer them before that year's correction deadline, unless the previous year's row has a date of export (`dateOfExportField`)
 * @property {Readonly<Record<string, string>>} prefilledOnLinkedRow - The value the template fills in for a column; a linked row that keeps it has left the column blank
 * @property {string} [dateOfExportField] - The date of export, on a table that records refused and stopped loads; once the previous year's row has one, a refusal or stop belongs on that row until that year's correction deadline passes
 * @property {{ tonnageField: string, dateField: string }} [exported] - The tonnage exported and date of export, on a table whose linked row may supply them; a previous year's row with a tonnage but no date may have been exported in the later year
 * @property {{ dateField: string, refusedField: string }} [receivedOverseas] - The overseas site's received date and refused answer, on a table that records them; a load the previous year's row has as refused cannot be received on a linked row
 * @property {(previousYearRow: Record<string, unknown>, previousYear: Year) => readonly CompleteConditionMet[]} completeConditionsMetBy - The complete conditions the previous year's row meets, so no row can link to it; empty while it is open. A date counts only if it is real and no later than the previous year.
 * @property {readonly RequiredOnPreviousYearRow[]} requiredOnPreviousYearRow - The columns the previous year's row should have by now; no row can link to it while one is blank, until the correction deadline passes
 * @property {readonly string[]} belongsOnPreviousYearRow - Columns reported in the previous year, so a linked row cannot give one the previous year's row left blank until that year's correction deadline passes
 * @property {readonly string[]} shownWhenCorrectedAfterDeadline - Columns the operator is told about when a linked row gives them differently once the previous year's correction deadline has passed; each is suppliable, so the linked row's value is the one used
 */

/**
 * @typedef {Object} TableSchema
 * @property {string} rowIdField - Field name containing the row identifier
 * @property {YearLinking} [linking] - Present on a table that links years (ADR-0060)
 * @property {readonly IdentifyingColumn[]} [identifyingColumns] - On a table a later year links to: the columns that let an operator recognise a row, in template order, with the template's headings
 * @property {WasteRecordType} wasteRecordType - The waste record type this table maps to (e.g. 'received', 'exported')
 * @property {string} sheetName - The spreadsheet sheet name for this table (e.g. 'Received', 'Exported')
 * @property {(rowData: Record<string, any>, rowIndex?: number) => {wasteRecordType: WasteRecordType, rowId: string, data: Record<string, any>}} rowTransformer - Function to transform a parsed row into waste record metadata
 * @property {string[]} requiredHeaders - Headers that must be present in the table
 * @property {Record<string, readonly string[]>} unfilledValues - Per-field values that indicate "unfilled" (e.g. dropdown placeholders)
 * @property {JoiObjectSchema} validationSchema - Joi schema for VAL010 (in-sheet validation of filled fields)
 * @property {ClassifyForWasteBalance | null} [classifyForWasteBalance] - Classifies a row for waste balance. Absent or null declares the table as by-design non-contributing: its rows are reported under nonBalanceAffecting with the TEMPLATE_SECTION_DOES_NOT_CONTRIBUTE_TO_WASTE_BALANCE exclusion reason, not as a data problem
 */

/** @typedef {{ field: string, heading: string }} IdentifyingColumn */

/**
 * @typedef {Pick<TableSchema, 'rowIdField' | 'wasteRecordType' | 'unfilledValues' | 'validationSchema'> & {
 *   identifyingColumns: readonly IdentifyingColumn[]
 * }} LinkedTable
 */

/** @typedef {Record<string, TableSchema>} TableSchemas - A template's table schemas by table name */

/**
 * @typedef {Object} Template
 * @property {number} minVersion - The lowest template version accepted
 * @property {number} [maxVersion] - The highest template version accepted, when the year accepts only versions known so far
 * @property {TableSchemas} tableSchemas
 */

/**
 * Each processing type's templates by year (ADR 0055).
 *
 * @type {Record<string, Record<number, Template>>}
 */
const TEMPLATES_BY_PROCESSING_TYPE = {
  [PROCESSING_TYPES.REPROCESSOR_INPUT]: REPROCESSOR_INPUT_TEMPLATES,
  [PROCESSING_TYPES.REPROCESSOR_OUTPUT]: REPROCESSOR_OUTPUT_TEMPLATES,
  [PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY]:
    REPROCESSOR_REGISTERED_ONLY_TEMPLATES,
  [PROCESSING_TYPES.EXPORTER]: EXPORTER_TEMPLATES,
  [PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY]:
    EXPORTER_REGISTERED_ONLY_TEMPLATES
}

/**
 * The template for a year and processing type. Callers must have validated
 * both, so a missing template is a programming error.
 *
 * @param {Year} year
 * @param {string} processingType
 * @returns {Template}
 */
export const getTemplate = (year, processingType) => {
  const template = TEMPLATES_BY_PROCESSING_TYPE[processingType]?.[year]
  if (!template) {
    throw new Error(`No ${processingType} summary log template for ${year}`)
  }
  return template
}

/**
 * The table schemas of the template for a year and processing type. Throws
 * when there is no template, like {@link getTemplate}.
 *
 * @param {Year} year
 * @param {ProcessingType} processingType
 * @returns {TableSchemas}
 */
export const tableSchemasOf = (year, processingType) =>
  getTemplate(year, processingType).tableSchemas

/**
 * Whether {@link getTemplate} has a template for the year and processing type.
 *
 * @param {Year} year
 * @param {string} processingType
 * @returns {boolean}
 */
export const hasTemplate = (year, processingType) =>
  TEMPLATES_BY_PROCESSING_TYPE[processingType]?.[year] !== undefined

/**
 * Every year any processing type has a template for, in no particular order.
 *
 * @returns {Year[]}
 */
export const yearsWithTemplates = () => [
  ...new Set(
    Object.values(TEMPLATES_BY_PROCESSING_TYPE).flatMap((templatesByYear) =>
      Object.keys(templatesByYear).map((year) => toYear(Number(year)))
    )
  )
]

/**
 * Every table of every year's templates.
 *
 * @returns {{processingType: ProcessingType, schema: TableSchema, tableName: string, year: Year}[]}
 */
export const everyTemplateTable = () =>
  yearsWithTemplates().flatMap((year) =>
    Object.values(PROCESSING_TYPES)
      .filter((processingType) => hasTemplate(year, processingType))
      .flatMap((processingType) =>
        Object.entries(tableSchemasOf(year, processingType)).map(
          ([tableName, schema]) => ({ processingType, schema, tableName, year })
        )
      )
  )

/**
 * Whether any processing type has a template for the year.
 *
 * @param {Year} year
 * @returns {boolean}
 */
export const hasTemplatesForYear = (year) =>
  Object.values(TEMPLATES_BY_PROCESSING_TYPE).some(
    (templatesByYear) => templatesByYear[year] !== undefined
  )

/**
 * @typedef {{ error: string, context?: Record<string, unknown> }} TemplateVersionFailure
 */

/**
 * Checks a template version against the summary log's year and the processing
 * type's template for the version's year (ADR 0055).
 *
 * @param {Object} params
 * @param {Year} params.year - The summary log's year
 * @param {string} params.processingType
 * @param {number} params.version
 * @returns {TemplateVersionFailure | null}
 */
export const checkTemplateVersion = ({ year, processingType, version }) => {
  const versionYear = templateYear(version)
  const template = TEMPLATES_BY_PROCESSING_TYPE[processingType]?.[versionYear]
  if (!template) {
    return { error: 'templateVersion.year' }
  }
  if (versionYear !== year) {
    return {
      error: 'templateVersion.yearMismatch',
      context: { year, actualYear: versionYear }
    }
  }
  if (version < template.minVersion) {
    return { error: 'number.min', context: { limit: template.minVersion } }
  }
  if (template.maxVersion !== undefined && version > template.maxVersion) {
    return { error: 'number.max', context: { limit: template.maxVersion } }
  }
  return null
}

/**
 * Aggregates unfilledValues from every table of a year's templates into a
 * single per-column map for the parser's unfilledValues option.
 *
 * @param {{tableSchemas: Record<string, Pick<TableSchema, 'unfilledValues'>>}[]} templatesForYear
 * @returns {Record<string, string[]>} Union of all unfilledValues across all tables
 */
const aggregateUnfilledValues = (templatesForYear) => {
  /** @type {Record<string, Set<string>>} */
  const sets = {}
  const allSchemas = templatesForYear.flatMap(({ tableSchemas }) =>
    Object.values(tableSchemas)
  )
  for (const { unfilledValues } of allSchemas) {
    for (const [field, values] of Object.entries(unfilledValues)) {
      sets[field] ??= new Set()
      values.forEach((v) => sets[field].add(v))
    }
  }
  return Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, [...v]]))
}

/**
 * The placeholders of every table in a year's templates, for the parser, which
 * reads a file before its processing type is known. Callers must have a year
 * with templates, so a year with none is a programming error.
 *
 * @param {Year} year
 * @returns {Record<string, string[]>}
 */
export const unfilledValuesForYear = (year) => {
  const templatesForYear = Object.values(TEMPLATES_BY_PROCESSING_TYPE).flatMap(
    (templatesByYear) => templatesByYear[year] ?? []
  )
  if (templatesForYear.length === 0) {
    throw new Error(`No summary log templates for ${year}`)
  }
  return aggregateUnfilledValues(templatesForYear)
}

/**
 * Whether any of a template's tables links years (ADR-0060).
 *
 * @param {Record<string, Pick<TableSchema, 'linking'>>} tableSchemas
 * @returns {boolean}
 */
export const linksYears = (tableSchemas) =>
  Object.values(tableSchemas).some(({ linking }) => linking !== undefined)

/**
 * Finds a table by waste record type in a template's table schemas.
 *
 * @template {Pick<TableSchema, 'wasteRecordType'>} S
 * @param {string} wasteRecordType - The waste record type to find (e.g. 'received', 'exported')
 * @param {Record<string, S>} tableSchemas
 * @returns {{ tableName: string, schema: S } | null}
 */
export const findSchemaByWasteRecordType = (wasteRecordType, tableSchemas) => {
  const match = Object.entries(tableSchemas).find(
    ([, schema]) => schema.wasteRecordType === wasteRecordType
  )
  return match ? { tableName: match[0], schema: match[1] } : null
}
