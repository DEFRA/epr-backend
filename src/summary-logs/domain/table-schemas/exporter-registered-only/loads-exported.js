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
  isDateNoLaterThan,
  isNo,
  isYes,
  ANSWERED_LATER_ON_LINKED_ROW,
  LOADS_EXPORTED_CHARACTER_LIMITS_2027,
  characterLimitSchemas
} from '../shared/index.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { createRowTransformer } from '#summary-logs/domain/table-schemas/shared/create-row-transformer.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { COMPLETE_CONDITION } from '#summary-logs/domain/linked-row.js'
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

  /** Headings of the 2026 template (V2.1). */
  identifyingColumns: Object.freeze([
    { field: FIELDS.ROW_ID, heading: 'Row ID' },
    {
      field: FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
      heading:
        'Tonnage of UK packaging waste exported (Recyclable proportion only)'
    },
    { field: FIELDS.DATE_OF_EXPORT, heading: 'Date of export' },
    { field: FIELDS.OSR_ID, heading: "Registered overseas reprocessor's ID" },
    {
      field: FIELDS.CONTAINER_NUMBER,
      heading:
        'Container or trailer number, or IMO vessel number if bulk shipment'
    }
  ]),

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

/** @import {CompleteConditionMet} from '#summary-logs/domain/linked-row.js' */
/** @import {Year} from '#common/helpers/dates/year.js' */
/** @import {LoadsExportedField} from './fields.js' */

/**
 * Neither refused nor stopped, so received; or refused or stopped and
 * repatriated. With no received date in this table, a received load's error
 * sits on the Previous year Row ID the operator entered.
 *
 * @param {Record<string, unknown>} row
 * @param {Year} year
 * @returns {readonly CompleteConditionMet<LoadsExportedField | typeof LOADS_EXPORTED_FIELDS_2027.PREVIOUS_YEAR_ROW_ID>[]}
 */
const completeConditionsMetBy = (row, year) => {
  const refused = row[FIELDS.WAS_THE_WASTE_REFUSED]
  const stopped = row[FIELDS.WAS_THE_WASTE_STOPPED]
  if (isNo(refused) && isNo(stopped)) {
    return [
      {
        condition: COMPLETE_CONDITION.RECEIVED_BY_OSR,
        reportedOn: LOADS_EXPORTED_FIELDS_2027.PREVIOUS_YEAR_ROW_ID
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
          condition: COMPLETE_CONDITION.REPATRIATED,
          reportedOn: FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED
        }
      ]
    : []
}

const EXPORT_DETAIL_COLUMNS = Object.freeze([
  FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
  FIELDS.DATE_OF_EXPORT,
  FIELDS.OSR_ID
])

export const LOADS_EXPORTED_2027 = {
  ...LOADS_EXPORTED,
  linking: {
    previousYearRowIdField: LOADS_EXPORTED_FIELDS_2027.PREVIOUS_YEAR_ROW_ID,
    suppliableOnLinkedRow: [
      FIELDS.WAS_THE_WASTE_REFUSED,
      FIELDS.WAS_THE_WASTE_STOPPED,
      FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED,
      FIELDS.OSR_NAME,
      FIELDS.OSR_COUNTRY,
      FIELDS.CUSTOMS_CODES,
      FIELDS.CONTAINER_NUMBER,
      // The 2026 template has no column for these, so only the linked row can give them
      LOADS_EXPORTED_FIELDS_2027.EXIT_PORT,
      LOADS_EXPORTED_FIELDS_2027.DWT_EXPORT_ID
    ],
    mayDifferBeforeCorrectionDeadline: [],
    answeredLaterOnLinkedRow: ANSWERED_LATER_ON_LINKED_ROW,
    dateOfExportField: FIELDS.DATE_OF_EXPORT,
    previousYearTable: LOADS_EXPORTED,
    prefilledOnLinkedRow: {},
    completeConditionsMetBy,
    completeConditionFields: [
      FIELDS.WAS_THE_WASTE_REFUSED,
      FIELDS.WAS_THE_WASTE_STOPPED,
      FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED
    ],
    requiredOnPreviousYearRow: [
      {
        whenAnyOf: EXPORT_DETAIL_COLUMNS,
        require: [...EXPORT_DETAIL_COLUMNS, FIELDS.BASEL_EXPORT_CODE]
      }
    ],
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
    [LOADS_EXPORTED_FIELDS_2027.DWT_EXPORT_ID]: createFreeTextFieldSchema(),
    ...characterLimitSchemas(LOADS_EXPORTED_CHARACTER_LIMITS_2027, {
      [FIELDS.CUSTOMS_CODES]: createFreeTextFieldSchema(),
      [FIELDS.CONTAINER_NUMBER]: createFreeTextFieldSchema()
    })
  })
}
