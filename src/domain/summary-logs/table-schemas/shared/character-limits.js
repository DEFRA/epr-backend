import Joi from 'joi'
import {
  RECEIVED_LOADS_FOR_REPROCESSING_FIELDS,
  SENT_ON_LOADS_FIELDS
} from './fields.js'
import { rowValidationOptionsOf } from '../validation-pipeline.js'

/** @import {AnySchema, CustomHelpers, ObjectSchema} from 'joi' */

export const CHARACTER_LIMIT = Object.freeze({
  REFERENCE: 20,
  VEHICLE_REGISTRATION: 12,
  CUSTOMS_CODE: 12,
  CUSTOMS_DECLARATION_NUMBER: 18
})

export const RECEIVED_LOADS_FOR_REPROCESSING_CHARACTER_LIMITS_2027 =
  Object.freeze({
    [RECEIVED_LOADS_FOR_REPROCESSING_FIELDS.YOUR_REFERENCE]:
      CHARACTER_LIMIT.REFERENCE,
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
  [SENT_ON_LOADS_FIELDS.YOUR_REFERENCE]: CHARACTER_LIMIT.REFERENCE,
  [SENT_ON_LOADS_FIELDS.WEIGHBRIDGE_TICKET]: CHARACTER_LIMIT.REFERENCE
})

const TOO_MANY_CHARACTERS = 'characterLimit.max'

/**
 * @param {number} limit
 * @returns {(value: unknown, helpers: CustomHelpers) => unknown}
 */
const characterLimitOf = (limit) => (value, helpers) => {
  // A row filled in from a previous-year row keeps that year's values, which
  // had no character limit.
  if (rowValidationOptionsOf(helpers).filledIn) {
    return value
  }
  const isText = typeof value === 'string' || typeof value === 'number'
  return isText && String(value).length > limit
    ? helpers.error(TOO_MANY_CHARACTERS, { limit })
    : value
}

/**
 * Limits a column's length to the 2027 template's character limit, on top of
 * any rule the column already has.
 *
 * @param {number} limit
 * @param {AnySchema} [schema]
 * @returns {AnySchema}
 */
export const createCharacterLimitSchema = (limit, schema = Joi.any()) =>
  schema.custom(characterLimitOf(limit)).messages({
    [TOO_MANY_CHARACTERS]: 'must be at most {#limit} characters'
  })

/**
 * @param {Record<string, number>} characterLimits - maximum characters by field
 * @returns {Record<string, AnySchema>}
 */
export const characterLimitSchemas = (characterLimits) =>
  Object.fromEntries(
    Object.entries(characterLimits).map(([field, limit]) => [
      field,
      createCharacterLimitSchema(limit)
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
