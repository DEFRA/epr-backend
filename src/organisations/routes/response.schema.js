import Joi from 'joi'

const statusHistoryEntrySchema = Joi.object({
  status: Joi.string().required(),
  updatedAt: Joi.date().required(),
  updatedBy: Joi.string()
}).unknown()

const statusHistorySchema = Joi.array().items(statusHistoryEntrySchema)

const registrationOrAccreditationSchema = Joi.object({
  id: Joi.string().required(),
  status: Joi.string(),
  statusHistory: statusHistorySchema
}).unknown()

/**
 * An organisation as the admin API serves it: the stored document with its
 * organisation number as the numeric `orgId`. Nested registration and
 * accreditation detail is left open.
 */
export const adminOrganisationSchema = Joi.object({
  accreditations: Joi.array().items(registrationOrAccreditationSchema),
  businessType: Joi.string(),
  companyDetails: Joi.object({ name: Joi.string().required() }).unknown(),
  formSubmission: Joi.object({
    id: Joi.string().required(),
    time: Joi.date().required()
  }).unknown(),
  id: Joi.string().required(),
  linkedDefraOrganisation: Joi.object({
    orgId: Joi.string().required(),
    orgName: Joi.string().required(),
    linkedBy: Joi.object({
      email: Joi.string().required(),
      id: Joi.string().required()
    }).required(),
    linkedAt: Joi.date().required()
  }),
  managementContactDetails: Joi.object().unknown(),
  orgId: Joi.number().integer().required(),
  partnership: Joi.object().unknown(),
  registrations: Joi.array().items(registrationOrAccreditationSchema),
  reprocessingNations: Joi.array().items(Joi.string()),
  schemaVersion: Joi.number(),
  status: Joi.string(),
  statusHistory: statusHistorySchema,
  submittedToRegulator: Joi.string(),
  submitterContactDetails: Joi.object().unknown(),
  users: Joi.array().items(Joi.object().unknown()),
  version: Joi.number().required(),
  wasteProcessingTypes: Joi.array().items(Joi.string())
})
  .unknown()
  .label('AdminOrganisation')
