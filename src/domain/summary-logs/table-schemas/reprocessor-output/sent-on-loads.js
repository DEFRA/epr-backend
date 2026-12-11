import Joi from 'joi'
import {
  DROPDOWN_PLACEHOLDER,
  SENT_ON_LOADS_CHARACTER_LIMITS_2027,
  createDateFieldSchema,
  withCharacterLimits
} from '../shared/index.js'
import { SENT_ON_LOADS_FIELDS as FIELDS } from './fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { createRowTransformer } from '#domain/summary-logs/table-schemas/shared/create-row-transformer.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'

/**
 * All fields - all optional for REPROCESSOR_OUTPUT
 */
const ALL_FIELDS = [
  FIELDS.ROW_ID,
  FIELDS.DATE_LOAD_LEFT_SITE,
  FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON,
  FIELDS.FINAL_DESTINATION_FACILITY_TYPE,
  FIELDS.FINAL_DESTINATION_NAME,
  FIELDS.FINAL_DESTINATION_ADDRESS,
  FIELDS.FINAL_DESTINATION_POSTCODE,
  FIELDS.FINAL_DESTINATION_EMAIL,
  FIELDS.FINAL_DESTINATION_PHONE,
  FIELDS.YOUR_REFERENCE,
  FIELDS.DESCRIPTION_WASTE,
  FIELDS.EWC_CODE,
  FIELDS.WEIGHBRIDGE_TICKET
]

/**
 * Table schema for SENT_ON_LOADS (REPROCESSOR_OUTPUT)
 *
 * Tracks waste sent on to other facilities.
 * All fields are optional for REPROCESSOR_OUTPUT.
 */
export const SENT_ON_LOADS = {
  rowIdField: FIELDS.ROW_ID,
  wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
  sheetName: 'Sent on',
  rowTransformer: createRowTransformer({
    wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
    processingType: PROCESSING_TYPES.REPROCESSOR_OUTPUT,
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
    [FIELDS.FINAL_DESTINATION_FACILITY_TYPE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.DESCRIPTION_WASTE]: DROPDOWN_PLACEHOLDER
  },

  /**
   * VAL010: Validation schema for filled fields
   *
   * All fields are OPTIONAL - validation only applies to fields that have values.
   *
   * EWC_CODE and WEIGHBRIDGE_TICKET are named in requiredHeaders only: no 2026
   * value-format rule and no unfilledValues entry, so they keep the pass-through
   * behaviour they had before being named (asserted in the schema tests). The
   * 2027 table limits the length of WEIGHBRIDGE_TICKET.
   */
  validationSchema: Joi.object({
    [FIELDS.DATE_LOAD_LEFT_SITE]: createDateFieldSchema()
  })
    .unknown(true)
    .prefs({ abortEarly: false })
}

export const SENT_ON_LOADS_2027 = withCharacterLimits(
  SENT_ON_LOADS,
  SENT_ON_LOADS_CHARACTER_LIMITS_2027
)
