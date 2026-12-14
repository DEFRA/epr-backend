import Joi from 'joi'

import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'

const statusValues = Object.values(PRN_STATUS)

const pageFields = {
  hasMore: Joi.boolean().required(),
  nextCursor: Joi.string()
}

const userSummarySchema = Joi.object({
  fullName: Joi.string(),
  jobTitle: Joi.string()
})

const externalStatusSchema = Joi.object({
  currentStatus: Joi.string()
    .valid(...statusValues)
    .required(),
  authorisedBy: userSummarySchema,
  authorisedAt: Joi.date(),
  acceptedAt: Joi.date(),
  rejectedAt: Joi.date(),
  cancelledAt: Joi.date()
})

const externalOrganisationFields = {
  name: Joi.string().required(),
  tradingName: Joi.string(),
  registrationType: Joi.string()
}

const externalAccreditationSchema = Joi.object({
  accreditationNumber: Joi.string().required(),
  accreditationYear: Joi.number().integer().required(),
  material: Joi.string().required(),
  submittedToRegulator: Joi.string().required(),
  glassRecyclingProcess: Joi.string(),
  siteAddress: Joi.object().unknown()
})

const externalPrnSchema = Joi.object({
  id: Joi.string().required(),
  prnNumber: Joi.string(),
  status: externalStatusSchema.required(),
  issuedByOrganisation: Joi.object({
    organisationNumber: Joi.string().required(),
    ...externalOrganisationFields
  }).required(),
  issuedToOrganisation: Joi.object({
    id: Joi.string().required(),
    ...externalOrganisationFields
  }).required(),
  accreditation: externalAccreditationSchema.required(),
  isDecemberWaste: Joi.boolean().required(),
  isExport: Joi.boolean().required(),
  obligationYear: Joi.number().integer().required(),
  tonnageValue: Joi.number().required(),
  issuerNotes: Joi.string()
})

/** A page of PRNs as the external (RPD) API serves them. */
export const externalPrnListResponseSchema = Joi.object({
  items: Joi.array().items(externalPrnSchema).required(),
  ...pageFields
}).label('ExternalPrnList')

const adminPrnSchema = Joi.object({
  id: Joi.string().required(),
  prnNumber: Joi.string().allow(null).required(),
  status: Joi.string()
    .valid(...statusValues)
    .required(),
  issuedToOrganisation: Joi.object({
    id: Joi.string().required(),
    ...externalOrganisationFields
  }).required(),
  tonnage: Joi.number().required(),
  material: Joi.string().required(),
  processToBeUsed: Joi.string().allow(null).required(),
  isDecemberWaste: Joi.boolean().required(),
  obligationYear: Joi.number().integer().required(),
  notes: Joi.string().allow(null).required(),
  issuedAt: Joi.date().allow(null).required(),
  issuedBy: Joi.object({
    id: Joi.string().required(),
    name: Joi.string().required(),
    position: Joi.string()
  })
    .allow(null)
    .required(),
  accreditationNumber: Joi.string().allow(null).required(),
  accreditationYear: Joi.number().integer().required(),
  submittedToRegulator: Joi.string().allow(null).required(),
  wasteProcessingType: Joi.string()
    .valid(...Object.values(WASTE_PROCESSING_TYPE))
    .required(),
  organisationName: Joi.string().required(),
  createdAt: Joi.date().required(),
  regulatorCancellable: Joi.boolean().required()
})

/** A page of PRNs as the admin API serves them. */
export const adminPrnListResponseSchema = Joi.object({
  items: Joi.array().items(adminPrnSchema).required(),
  ...pageFields
}).label('AdminPrnList')

/** The PRN as it stands after an admin cancels it. */
export const adminPrnCancelResponseSchema = Joi.object({
  id: Joi.string().required(),
  prnNumber: Joi.string().allow(null),
  status: Joi.string()
    .valid(...statusValues)
    .required(),
  tonnage: Joi.number().required(),
  obligationYear: Joi.number().integer().required(),
  updatedAt: Joi.date().required()
}).label('AdminPrnCancelled')
