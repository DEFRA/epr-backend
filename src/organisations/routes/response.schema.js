import Joi from 'joi'

import {
  ACCREDITATION_STATUS,
  ORGANISATION_STATUS,
  REGISTRATION_STATUS,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'
import {
  accreditationStatusHistoryItemSchema,
  linkedDefraOrganisationSchema,
  registrationStatusHistoryItemSchema,
  statusHistoryItemSchema
} from '#repositories/organisations/schema/base.js'

const enumOf = (values, label) =>
  Joi.string()
    .valid(...Object.values(values))
    .label(label)

const organisationStatusSchema = enumOf(
  ORGANISATION_STATUS,
  'OrganisationStatus'
)
const registrationStatusSchema = enumOf(
  REGISTRATION_STATUS,
  'RegistrationStatus'
)
const accreditationStatusSchema = enumOf(
  ACCREDITATION_STATUS,
  'AccreditationStatus'
)

/**
 * @param {import('joi').ObjectSchema} itemSchema
 * @param {import('joi').StringSchema} statusSchema
 * @param {string} label
 */
const statusHistoryOf = (itemSchema, statusSchema, label) =>
  Joi.array()
    .items(itemSchema.keys({ status: statusSchema.required() }).label(label))
    .label(`${label}s`)

const linkedDefraOrganisationResponseSchema = linkedDefraOrganisationSchema
  .keys({
    linkedBy: linkedDefraOrganisationSchema
      .extract('linkedBy')
      .label('LinkedDefraOrganisationLinkedBy')
  })
  .label('LinkedDefraOrganisation')

const registrationSummarySchema = Joi.object({
  id: Joi.string().required(),
  status: registrationStatusSchema,
  statusHistory: statusHistoryOf(
    registrationStatusHistoryItemSchema,
    registrationStatusSchema,
    'RegistrationStatusHistoryItem'
  )
})
  .unknown()
  .label('AdminOrganisationRegistration')

const accreditationSummarySchema = Joi.object({
  id: Joi.string().required(),
  status: accreditationStatusSchema,
  statusHistory: statusHistoryOf(
    accreditationStatusHistoryItemSchema,
    accreditationStatusSchema,
    'AccreditationStatusHistoryItem'
  )
})
  .unknown()
  .label('AdminOrganisationAccreditation')

/**
 * An organisation as the admin API serves it: the stored document with its
 * organisation number as the numeric `orgId`. Nested registration and
 * accreditation detail is left open.
 */
export const adminOrganisationSchema = Joi.object({
  accreditations: Joi.array()
    .items(accreditationSummarySchema)
    .label('AdminOrganisationAccreditations'),
  businessType: Joi.string(),
  companyDetails: Joi.object({ name: Joi.string().required() })
    .unknown()
    .label('AdminOrganisationCompanyDetails'),
  formSubmission: Joi.object({
    id: Joi.string().required(),
    time: Joi.date().required()
  })
    .unknown()
    .label('AdminOrganisationFormSubmission'),
  id: Joi.string().required(),
  linkedDefraOrganisation: linkedDefraOrganisationResponseSchema,
  managementContactDetails: Joi.object()
    .unknown()
    .label('AdminOrganisationManagementContact'),
  orgId: Joi.number().integer().required(),
  partnership: Joi.object().unknown().label('AdminOrganisationPartnership'),
  registrations: Joi.array()
    .items(registrationSummarySchema)
    .label('AdminOrganisationRegistrations'),
  reprocessingNations: Joi.array()
    .items(Joi.string())
    .label('ReprocessingNations'),
  schemaVersion: Joi.number(),
  status: organisationStatusSchema,
  statusHistory: statusHistoryOf(
    statusHistoryItemSchema,
    enumOf(
      { ...ACCREDITATION_STATUS, ACTIVE: ORGANISATION_STATUS.ACTIVE },
      'OrganisationStatusHistoryStatus'
    ),
    'OrganisationStatusHistoryItem'
  ),
  submittedToRegulator: Joi.string(),
  submitterContactDetails: Joi.object()
    .unknown()
    .label('AdminOrganisationSubmitterContact'),
  users: Joi.array()
    .items(Joi.object().unknown().label('AdminOrganisationUser'))
    .label('AdminOrganisationUsers'),
  version: Joi.number().required(),
  wasteProcessingTypes: Joi.array()
    .items(enumOf(WASTE_PROCESSING_TYPE, 'WasteProcessingType'))
    .label('WasteProcessingTypes')
})
  .unknown()
  .label('AdminOrganisation')
