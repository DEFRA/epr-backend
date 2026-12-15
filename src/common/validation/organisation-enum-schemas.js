import Joi from 'joi'

import {
  ACCREDITATION_STATUS,
  ORGANISATION_STATUS,
  REGISTRATION_STATUS,
  REGULATOR,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'

import { materialSchema } from './material-schema.js'

// Each is labelled once, so the OpenAPI document names it once

/**
 * @param {Record<string, string>} values
 * @param {string} label
 */
const enumOf = (values, label) =>
  Joi.string()
    .valid(...Object.values(values))
    .label(label)

export const organisationStatusSchema = enumOf(
  ORGANISATION_STATUS,
  'OrganisationStatus'
)

export const registrationStatusSchema = enumOf(
  REGISTRATION_STATUS,
  'RegistrationStatus'
)

export const accreditationStatusSchema = enumOf(
  ACCREDITATION_STATUS,
  'AccreditationStatus'
)

/** The resolved material, with glass split by recycling process. */
export const resolvedMaterialSchema = materialSchema.label('ResolvedMaterial')

export const regulatorSchema = enumOf(REGULATOR, 'Regulator')

export const wasteProcessingTypeSchema = enumOf(
  WASTE_PROCESSING_TYPE,
  'WasteProcessingType'
)
