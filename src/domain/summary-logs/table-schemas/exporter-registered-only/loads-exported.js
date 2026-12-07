import Joi from 'joi'
import {
  LOADS_EXPORTED_FIELDS as FIELDS,
  LOADS_EXPORTED_FIELDS_2027,
  ROW_ID_MINIMUMS
} from './fields.js'
import {
  createRowIdSchema,
  createUnboundedWeightFieldSchema,
  createDateFieldSchema,
  createThreeDigitIdSchema,
  createEnumFieldSchema,
  createYesNoFieldSchema,
  createFreeTextFieldSchema,
  DROPDOWN_PLACEHOLDER,
  MESSAGES,
  BASEL_CODES,
  isAnswered,
  isDateNoLaterThan,
  isNo,
  isYes,
  ANSWERED_LATER_ON_LINKED_ROW
} from '../shared/index.js'
import { WASTE_RECORD_TYPE } from '#domain/waste-records/model.js'
import { createRowTransformer } from '#domain/waste-records/row-transformers/create-row-transformer.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { PREVIOUS_YEAR_ROW_COMPLETION } from '#domain/summary-logs/linked-row.js'
const ALL_FIELDS = Object.values(FIELDS)

/**
 * Table schema for LOADS_EXPORTED (EXPORTER_REGISTERED_ONLY)
 *
 * New table for registered-only exporters — tracks the export event.
 * Fields were previously part of RECEIVED_LOADS_FOR_EXPORT in the accredited template
 * but are split out here, with additional fields for refused/stopped waste tracking.
 */
export const LOADS_EXPORTED = {
  rowIdField: FIELDS.ROW_ID,
  wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
  sheetName: 'Exported (sections 2 and 3)',
  rowTransformer: createRowTransformer({
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    processingType: PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY,
    rowIdField: FIELDS.ROW_ID
  }),

  /**
   * VAL008: All columns that must be present in the uploaded file
   */
  requiredHeaders: ALL_FIELDS,

  /**
   * Per-field values that indicate "unfilled"
   */
  unfilledValues: {
    [FIELDS.BASEL_EXPORT_CODE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.WAS_THE_WASTE_REFUSED]: DROPDOWN_PLACEHOLDER,
    [FIELDS.WAS_THE_WASTE_STOPPED]: DROPDOWN_PLACEHOLDER,
    [FIELDS.OSR_COUNTRY]: DROPDOWN_PLACEHOLDER
  },

  /**
   * VAL010: Validation schema for filled fields
   */
  validationSchema: Joi.object({
    [FIELDS.ROW_ID]: createRowIdSchema(ROW_ID_MINIMUMS.LOADS_EXPORTED),
    [FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED]:
      createUnboundedWeightFieldSchema(),
    [FIELDS.DATE_OF_EXPORT]: createDateFieldSchema(),
    [FIELDS.OSR_ID]: createThreeDigitIdSchema(),
    [FIELDS.BASEL_EXPORT_CODE]: createEnumFieldSchema(
      BASEL_CODES,
      MESSAGES.MUST_BE_VALID_BASEL_CODE
    ),
    [FIELDS.WAS_THE_WASTE_REFUSED]: createYesNoFieldSchema(),
    [FIELDS.WAS_THE_WASTE_STOPPED]: createYesNoFieldSchema(),
    [FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED]:
      createDateFieldSchema(),
    [FIELDS.CUSTOMS_CODES]: createFreeTextFieldSchema(),
    [FIELDS.CONTAINER_NUMBER]: createFreeTextFieldSchema()
  })
    .unknown(true)
    .prefs({ abortEarly: false })
}

/** @import {PreviousYearRowCompletionAt} from '#domain/summary-logs/linked-row.js' */
/** @import {Year} from '#common/helpers/dates/year.js' */
/** @import {LoadsExportedField} from './fields.js' */

/**
 * Neither refused nor stopped, so received; or refused or stopped and
 * repatriated. With no received date in this table, a received load's error
 * sits on the Previous year Row ID the operator entered.
 *
 * @param {Record<string, unknown>} row
 * @param {Year} year
 * @returns {readonly PreviousYearRowCompletionAt[]}
 */
const loadExportedCompletionsOf = (row, year) => {
  const refused = row[FIELDS.WAS_THE_WASTE_REFUSED]
  const stopped = row[FIELDS.WAS_THE_WASTE_STOPPED]
  if (isNo(refused) && isNo(stopped)) {
    return [
      {
        completion: PREVIOUS_YEAR_ROW_COMPLETION.RECEIVED_BY_OSR,
        field: LOADS_EXPORTED_FIELDS_2027.PREVIOUS_YEAR_ROW_ID
      }
    ]
  }
  return (isYes(refused) || isYes(stopped)) &&
    isDateNoLaterThan(
      row[FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED],
      year
    )
    ? [
        {
          completion: PREVIOUS_YEAR_ROW_COMPLETION.REPATRIATED,
          field: FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED
        }
      ]
    : []
}

const EXPORT_DETAIL_COLUMNS = Object.freeze([
  FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
  FIELDS.DATE_OF_EXPORT,
  FIELDS.OSR_ID
])

const EXPORT_COLUMNS = Object.freeze([
  ...EXPORT_DETAIL_COLUMNS,
  FIELDS.BASEL_EXPORT_CODE
])

/**
 * @param {Record<string, unknown>} row
 * @returns {readonly LoadsExportedField[]}
 */
const loadExportedMissingFieldsOf = (row) =>
  EXPORT_DETAIL_COLUMNS.some((field) => isAnswered(row[field]))
    ? EXPORT_COLUMNS.filter((field) => !isAnswered(row[field]))
    : []

export const LOADS_EXPORTED_2027 = {
  ...LOADS_EXPORTED,
  linking: {
    previousYearRowIdField: LOADS_EXPORTED_FIELDS_2027.PREVIOUS_YEAR_ROW_ID,
    suppliableOnLinkedRow: [
      FIELDS.WAS_THE_WASTE_REFUSED,
      FIELDS.WAS_THE_WASTE_STOPPED,
      FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED
    ],
    mayDifferBeforeCorrectionDeadline: [],
    answeredLaterOnLinkedRow: ANSWERED_LATER_ON_LINKED_ROW,
    prefilledOnLinkedRow: {},
    exported: {
      tonnageField: FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
      dateField: FIELDS.DATE_OF_EXPORT
    },
    completionsOf: loadExportedCompletionsOf,
    missingFieldsOf: loadExportedMissingFieldsOf,
    belongsOnPreviousYearRow: []
  },
  requiredHeaders: [
    ...LOADS_EXPORTED.requiredHeaders,
    ...Object.values(LOADS_EXPORTED_FIELDS_2027)
  ],
  validationSchema: LOADS_EXPORTED.validationSchema.keys({
    [LOADS_EXPORTED_FIELDS_2027.PREVIOUS_YEAR_ROW_ID]: createRowIdSchema(
      ROW_ID_MINIMUMS.LOADS_EXPORTED
    ).optional(),
    [LOADS_EXPORTED_FIELDS_2027.EXIT_PORT]: createFreeTextFieldSchema(),
    [LOADS_EXPORTED_FIELDS_2027.DWT_EXPORT_ID]: createFreeTextFieldSchema()
  })
}
