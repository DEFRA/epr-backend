import Joi from 'joi'

import {
  accreditationStatusSchema,
  organisationStatusSchema,
  registrationStatusSchema,
  regulatorSchema,
  wasteProcessingTypeSchema
} from '#common/validation/organisation-enum-schemas.js'
import {
  organisationInsertSchema,
  reprocessingNationSchema
} from '#repositories/organisations/schema/organisation.js'
import {
  STATUS_HISTORY_STATUSES,
  accreditationStatusHistoryItemSchema,
  linkedDefraOrganisationSchema,
  registrationStatusHistoryItemSchema,
  statusHistoryItemSchema
} from '#repositories/organisations/schema/base.js'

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
  businessType: organisationInsertSchema
    .extract('businessType')
    .label('BusinessType'),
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
    .items(reprocessingNationSchema.label('ReprocessingNation'))
    .label('ReprocessingNations'),
  schemaVersion: Joi.number(),
  status: organisationStatusSchema,
  statusHistory: statusHistoryOf(
    statusHistoryItemSchema,
    Joi.string()
      .valid(...STATUS_HISTORY_STATUSES)
      .label('OrganisationStatusHistoryStatus'),
    'OrganisationStatusHistoryItem'
  ),
  submittedToRegulator: regulatorSchema,
  submitterContactDetails: Joi.object()
    .unknown()
    .label('AdminOrganisationSubmitterContact'),
  users: Joi.array()
    .items(Joi.object().unknown().label('AdminOrganisationUser'))
    .label('AdminOrganisationUsers'),
  version: Joi.number().required(),
  wasteProcessingTypes: Joi.array()
    .items(wasteProcessingTypeSchema)
    .label('WasteProcessingTypes')
})
  .unknown()
  .label('AdminOrganisation')
