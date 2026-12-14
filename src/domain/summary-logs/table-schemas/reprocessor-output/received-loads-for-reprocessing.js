import Joi from 'joi'
import {
  DROPDOWN_PLACEHOLDER,
  RECEIVED_LOADS_FOR_REPROCESSING_CHARACTER_LIMITS_2027,
  characterLimitSchemas,
  createDateFieldSchema,
  createFreeTextFieldSchema
} from '../shared/index.js'
import {
  RECEIVED_LOADS_FIELDS as FIELDS,
  RECEIVED_LOADS_FIELDS_2027
} from './fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { createRowTransformer } from '#domain/summary-logs/table-schemas/shared/create-row-transformer.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
/**
 * All fields - all optional for REPROCESSOR_OUTPUT
 */
const ALL_FIELDS = [
  FIELDS.ROW_ID,
  FIELDS.DATE_RECEIVED_FOR_REPROCESSING,
  FIELDS.EWC_CODE,
  FIELDS.DESCRIPTION_WASTE,
  FIELDS.WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE,
  FIELDS.GROSS_WEIGHT,
  FIELDS.TARE_WEIGHT,
  FIELDS.PALLET_WEIGHT,
  FIELDS.NET_WEIGHT,
  FIELDS.BAILING_WIRE_PROTOCOL,
  FIELDS.HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION,
  FIELDS.WEIGHT_OF_NON_TARGET_MATERIALS,
  FIELDS.RECYCLABLE_PROPORTION_PERCENTAGE,
  FIELDS.TONNAGE_RECEIVED_FOR_RECYCLING,
  FIELDS.SUPPLIER_NAME,
  FIELDS.SUPPLIER_ADDRESS,
  FIELDS.SUPPLIER_POSTCODE,
  FIELDS.SUPPLIER_EMAIL,
  FIELDS.SUPPLIER_PHONE_NUMBER,
  FIELDS.ACTIVITIES_CARRIED_OUT_BY_SUPPLIER,
  FIELDS.YOUR_REFERENCE,
  FIELDS.WEIGHBRIDGE_TICKET,
  FIELDS.CARRIER_NAME,
  FIELDS.CBD_REG_NUMBER,
  FIELDS.CARRIER_VEHICLE_REGISTRATION_NUMBER
]

/**
 * Table schema for RECEIVED_LOADS_FOR_REPROCESSING (REPROCESSOR_OUTPUT)
 *
 * Tracks waste received for reprocessing.
 * All fields are optional for REPROCESSOR_OUTPUT.
 */
export const RECEIVED_LOADS_FOR_REPROCESSING = {
  rowIdField: FIELDS.ROW_ID,
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  sheetName: 'Received',
  rowTransformer: createRowTransformer({
    wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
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
    [FIELDS.EWC_CODE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.DESCRIPTION_WASTE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.BAILING_WIRE_PROTOCOL]: DROPDOWN_PLACEHOLDER,
    [FIELDS.HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION]: DROPDOWN_PLACEHOLDER
  },

  /**
   * VAL010: Validation schema for filled fields
   *
   * All fields are OPTIONAL - validation only applies to fields that have values.
   */
  validationSchema: Joi.object({
    [FIELDS.DATE_RECEIVED_FOR_REPROCESSING]: createDateFieldSchema()
  })
    .unknown(true)
    .prefs({ abortEarly: false })
}

export const RECEIVED_LOADS_FOR_REPROCESSING_2027 = {
  ...RECEIVED_LOADS_FOR_REPROCESSING,
  requiredHeaders: [
    ...RECEIVED_LOADS_FOR_REPROCESSING.requiredHeaders,
    ...Object.values(RECEIVED_LOADS_FIELDS_2027)
  ],
  validationSchema: RECEIVED_LOADS_FOR_REPROCESSING.validationSchema.keys({
    [RECEIVED_LOADS_FIELDS_2027.DWT_SUPPLY_ID]: createFreeTextFieldSchema(),
    ...characterLimitSchemas(
      RECEIVED_LOADS_FOR_REPROCESSING_CHARACTER_LIMITS_2027
    )
  })
}
