import Joi from 'joi'

import { wasteProcessingTypeSchema } from '#common/validation/organisation-enum-schemas.js'
import {
  GLASS_RECYCLING_PROCESS,
  MATERIAL,
  REGULATOR
} from '#domain/organisations/model.js'
import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'

const prnStatusValueSchema = Joi.string()
  .valid(...Object.values(PRN_STATUS))
  .label('PrnStatusValue')

const materialSchema = Joi.string()
  .valid(...Object.values(MATERIAL))
  .label('Material')

const regulatorSchema = Joi.string()
  .valid(...Object.values(REGULATOR))
  .label('Regulator')

const glassRecyclingProcessSchema = Joi.string()
  .valid(...Object.values(GLASS_RECYCLING_PROCESS))
  .label('GlassRecyclingProcess')

const pageFields = {
  hasMore: Joi.boolean().required(),
  nextCursor: Joi.string()
}

const userSummarySchema = Joi.object({
  fullName: Joi.string(),
  jobTitle: Joi.string()
}).label('PrnUserSummary')

const externalStatusSchema = Joi.object({
  currentStatus: prnStatusValueSchema.required(),
  authorisedBy: userSummarySchema,
  authorisedAt: Joi.date(),
  acceptedAt: Joi.date(),
  rejectedAt: Joi.date(),
  cancelledAt: Joi.date()
}).label('PrnStatus')

const externalOrganisationFields = {
  name: Joi.string().required(),
  tradingName: Joi.string(),
  registrationType: Joi.string()
}

const externalAccreditationSchema = Joi.object({
  accreditationNumber: Joi.string().required(),
  accreditationYear: Joi.number().integer().required(),
  material: materialSchema.required(),
  submittedToRegulator: regulatorSchema.required(),
  glassRecyclingProcess: glassRecyclingProcessSchema,
  siteAddress: Joi.object().unknown().label('PrnSiteAddress')
}).label('PrnAccreditation')

const issuedByOrganisationSchema = Joi.object({
  organisationNumber: Joi.string().required(),
  ...externalOrganisationFields
}).label('IssuedByOrganisation')

const issuedToOrganisationSchema = Joi.object({
  id: Joi.string().required(),
  ...externalOrganisationFields
}).label('IssuedToOrganisation')

const externalPrnSchema = Joi.object({
  id: Joi.string().required(),
  prnNumber: Joi.string(),
  status: externalStatusSchema.required(),
  issuedByOrganisation: issuedByOrganisationSchema.required(),
  issuedToOrganisation: issuedToOrganisationSchema.required(),
  accreditation: externalAccreditationSchema.required(),
  isDecemberWaste: Joi.boolean().required(),
  isExport: Joi.boolean().required(),
  obligationYear: Joi.number().integer().required(),
  tonnageValue: Joi.number().required(),
  issuerNotes: Joi.string()
}).label('ExternalPrn')

/** A page of PRNs as the external (RPD) API serves them. */
export const externalPrnListResponseSchema = Joi.object({
  items: Joi.array().items(externalPrnSchema).label('ExternalPrns').required(),
  ...pageFields
}).label('ExternalPrnList')

const adminPrnSchema = Joi.object({
  id: Joi.string().required(),
  prnNumber: Joi.string().allow(null).required(),
  status: prnStatusValueSchema.required(),
  issuedToOrganisation: issuedToOrganisationSchema.required(),
  tonnage: Joi.number().required(),
  material: materialSchema.required(),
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
    .label('PrnIssuedBy')
    .allow(null)
    .required(),
  accreditationNumber: Joi.string().allow(null).required(),
  accreditationYear: Joi.number().integer().required(),
  submittedToRegulator: regulatorSchema
    .label('AdminPrnRegulator')
    .allow(null)
    .required(),
  wasteProcessingType: wasteProcessingTypeSchema.required(),
  organisationName: Joi.string().required(),
  createdAt: Joi.date().required(),
  regulatorCancellable: Joi.boolean().required()
}).label('AdminPrn')

/** A page of PRNs as the admin API serves them. */
export const adminPrnListResponseSchema = Joi.object({
  items: Joi.array().items(adminPrnSchema).label('AdminPrns').required(),
  ...pageFields
}).label('AdminPrnList')

/** The PRN as it stands after an admin cancels it. */
export const adminPrnCancelResponseSchema = Joi.object({
  id: Joi.string().required(),
  prnNumber: Joi.string().allow(null),
  status: prnStatusValueSchema.required(),
  tonnage: Joi.number().required(),
  obligationYear: Joi.number().integer().required(),
  updatedAt: Joi.date().required()
}).label('AdminPrnCancelled')
