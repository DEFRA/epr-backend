/**
 * A validated row containing weight fields.
 * Used as a type guard target - after checking field presence,
 * these fields are guaranteed to be numbers.
 * @typedef {Object} ValidatedWeightRow
 * @property {number} GROSS_WEIGHT
 * @property {number} TARE_WEIGHT
 * @property {number} PALLET_WEIGHT
 * @property {number} NET_WEIGHT
 */

export {
  MESSAGES,
  YES_NO_VALUES,
  DROPDOWN_PLACEHOLDER
} from './joi-messages.js'
export { isAnswered, isNo, isYes } from './answers.js'
export { ANSWERED_LATER_ON_LINKED_ROW } from './answered-later.js'
export {
  areNumbersEqual,
  isProductCorrect,
  LINKED_ROW_ROUNDING_ALLOWANCE
} from './number-validation.js'
export { createRowIdSchema, toRowId } from './row-id.schema.js'

// Field schema factories
export {
  createWeightFieldSchema,
  createUnboundedWeightFieldSchema,
  createYesNoFieldSchema,
  createFirstOfMonthFieldSchema,
  createDateFieldSchema,
  isDateNoLaterThan,
  createThreeDigitIdSchema,
  toThreeDigitId,
  createPercentageFieldSchema,
  createFreeTextFieldSchema,
  createEnumFieldSchema
} from './field-schemas.js'

// Shared field definitions
export {
  SENT_ON_LOADS_FIELDS,
  RECEIVED_LOADS_FOR_REPROCESSING_FIELDS,
  RECEIVED_LOADS_FOR_REPROCESSING_FIELDS_2027
} from './fields.js'

// Schema factories
export { createSentOnLoadsSchema } from './sent-on-loads-schema.js'
export {
  CHARACTER_LIMIT,
  LOADS_EXPORTED_CHARACTER_LIMITS_2027,
  RECEIVED_LOADS_FOR_EXPORT_CHARACTER_LIMITS_2027,
  RECEIVED_LOADS_FOR_REPROCESSING_CHARACTER_LIMITS_2027,
  REPROCESSED_LOADS_CHARACTER_LIMITS_2027,
  SENT_ON_LOADS_CHARACTER_LIMITS_2027,
  characterLimitSchemas,
  withCharacterLimits
} from './character-limits.js'

// Enums
export { EWC_CODES } from './enums/ewc-codes.js'
export { RECYCLABLE_PROPORTION_METHODS } from './enums/recyclable-proportion-methods.js'
export {
  WASTE_DESCRIPTIONS,
  WASTE_DESCRIPTIONS_2027
} from './enums/waste-descriptions.js'
export { BASEL_CODES } from './enums/basel-codes.js'
export { EXPORT_CONTROLS } from './enums/export-controls.js'
