import Joi from 'joi'
import {
  RECEIVED_LOADS_FOR_REPROCESSING_FIELDS,
  SENT_ON_LOADS_FIELDS
} from './fields.js'
import { rowValidationOptionsOf } from '../validation-pipeline.js'

/** @import {AnySchema, CustomHelpers, ObjectSchema} from 'joi' */

export const CHARACTER_LIMIT = Object.freeze({
  REFERENCE: 20,
  YOUR_REFERENCE: 100,
  VEHICLE_REGISTRATION: 12,
  CUSTOMS_CODE: 12,
  CUSTOMS_DECLARATION_NUMBER: 18
})

export const RECEIVED_LOADS_FOR_REPROCESSING_CHARACTER_LIMITS_2027 =
  Object.freeze({
    [RECEIVED_LOADS_FOR_REPROCESSING_FIELDS.YOUR_REFERENCE]:
      CHARACTER_LIMIT.YOUR_REFERENCE,
    [RECEIVED_LOADS_FOR_REPROCESSING_FIELDS.WEIGHBRIDGE_TICKET]:
      CHARACTER_LIMIT.REFERENCE,
    [RECEIVED_LOADS_FOR_REPROCESSING_FIELDS.CARRIER_VEHICLE_REGISTRATION_NUMBER]:
      CHARACTER_LIMIT.VEHICLE_REGISTRATION
  })

export const REPROCESSED_LOADS_CHARACTER_LIMITS_2027 = Object.freeze({
  WEIGHBRIDGE_TICKET_NUMBER: CHARACTER_LIMIT.REFERENCE,
  HAULIER_VEHICLE_REGISTRATION_NUMBER: CHARACTER_LIMIT.VEHICLE_REGISTRATION
})

export const SENT_ON_LOADS_CHARACTER_LIMITS_2027 = Object.freeze({
  [SENT_ON_LOADS_FIELDS.YOUR_REFERENCE]: CHARACTER_LIMIT.YOUR_REFERENCE,
  [SENT_ON_LOADS_FIELDS.WEIGHBRIDGE_TICKET]: CHARACTER_LIMIT.REFERENCE
})

export const RECEIVED_LOADS_FOR_EXPORT_CHARACTER_LIMITS_2027 = Object.freeze({
  CUSTOMS_CODES: CHARACTER_LIMIT.CUSTOMS_CODE,
  CONTAINER_NUMBER: CHARACTER_LIMIT.REFERENCE,
  YOUR_REFERENCE: CHARACTER_LIMIT.YOUR_REFERENCE,
  WEIGHBRIDGE_TICKET: CHARACTER_LIMIT.REFERENCE,
  WASTE_TRANSFER_NOTE: CHARACTER_LIMIT.REFERENCE,
  CARRIER_VEHICLE_REGISTRATION_NUMBER: CHARACTER_LIMIT.VEHICLE_REGISTRATION,
  BILL_OF_LANDING_REFERENCE_NUMBER: CHARACTER_LIMIT.REFERENCE,
  CUSTOMS_DECLARATION_NUMBER: CHARACTER_LIMIT.CUSTOMS_DECLARATION_NUMBER
})

export const LOADS_EXPORTED_CHARACTER_LIMITS_2027 = Object.freeze({
  CUSTOMS_CODES: CHARACTER_LIMIT.CUSTOMS_CODE,
  CONTAINER_NUMBER: CHARACTER_LIMIT.REFERENCE
})

/**
 * Whether the cell holds the previous-year row's value: a linked row takes
 * each column it doesn't supply from that row, which had no character limit.
 *
 * @param {string} field
 * @param {CustomHelpers} helpers
 * @returns {boolean}
 */
const isFromPreviousYearRow = (field, helpers) => {
  const { filledIn, suppliedFields = [] } = rowValidationOptionsOf(helpers)
  return filledIn === true && !suppliedFields.includes(field)
}

/**
 * @param {string} field
 * @param {number} limit
 * @returns {(value: unknown, helpers: CustomHelpers) => unknown}
 */
const characterLimitOf = (field, limit) => (value, helpers) => {
  if (isFromPreviousYearRow(field, helpers)) {
    return value
  }
  const isText = typeof value === 'string' || typeof value === 'number'
  return isText && String(value).length > limit
    ? helpers.error('string.max', { limit })
    : value
}

/**
 * @param {string} field
 * @param {number} limit
 * @param {AnySchema} schema
 * @returns {AnySchema}
 */
const createCharacterLimitSchema = (field, limit, schema) =>
  schema.custom(characterLimitOf(field, limit)).messages({
    'string.max': 'must be at most {#limit} characters'
  })

/**
 * Limits each column's length to the 2027 template's character limit, on top
 * of the rule given for it in `existingSchemas`.
 *
 * @param {Record<string, number>} characterLimits - maximum characters by field
 * @param {Record<string, AnySchema>} [existingSchemas] - by field
 * @returns {Record<string, AnySchema>}
 */
export const characterLimitSchemas = (characterLimits, existingSchemas = {}) =>
  Object.fromEntries(
    Object.entries(characterLimits).map(([field, limit]) => [
      field,
      createCharacterLimitSchema(
        field,
        limit,
        existingSchemas[field] ?? Joi.any()
      )
    ])
  )

/**
 * @template {{ validationSchema: ObjectSchema }} Table
 * @param {Table} table
 * @param {Record<string, number>} characterLimits - maximum characters by field
 * @returns {Table}
 */
export const withCharacterLimits = (table, characterLimits) => ({
  ...table,
  validationSchema: table.validationSchema.keys(
    characterLimitSchemas(characterLimits)
  )
})
