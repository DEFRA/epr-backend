import { createFreeTextFieldSchema } from './field-schemas.js'
import {
  RECEIVED_LOADS_FOR_REPROCESSING_FIELDS,
  SENT_ON_LOADS_FIELDS
} from './fields.js'

/** @import Joi from 'joi' */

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

export const SENT_ON_LOADS_CHARACTER_LIMITS_2027 = Object.freeze({
  [SENT_ON_LOADS_FIELDS.YOUR_REFERENCE]: CHARACTER_LIMIT.REFERENCE,
  [SENT_ON_LOADS_FIELDS.WEIGHBRIDGE_TICKET]: CHARACTER_LIMIT.REFERENCE
})

/**
 * @param {Record<string, number>} characterLimits - maximum characters by field
 * @returns {Record<string, Joi.StringSchema>}
 */
export const characterLimitSchemas = (characterLimits) =>
  Object.fromEntries(
    Object.entries(characterLimits).map(([field, limit]) => [
      field,
      createFreeTextFieldSchema(limit)
    ])
  )

/**
 * @template {{ validationSchema: Joi.ObjectSchema }} Table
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
