import {
  BUSINESS_TYPE,
  NATION,
  ORGANISATION_STATUS,
  REGULATOR,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'
import Joi from 'joi'
import {
  accreditationSchema,
  accreditationUpdateSchema
} from './accreditation.js'
import {
  collatedUserSchema,
  companyDetailsSchema,
  formSubmissionSchema,
  idSchema,
  linkedDefraOrganisationSchema,
  partnershipSchema,
  userSchema
} from './base.js'
import { registrationSchema, registrationUpdateSchema } from './registration.js'
import {
  CURRENT_SCHEMA_VERSION,
  PREVIOUS_SCHEMA_VERSION,
  validateImmutableFields
} from './helpers.js'

export { idSchema, statusHistoryItemSchema } from './base.js'
export { registrationSchema } from './registration.js'

/** The orgId an organisation is stored under, which is its organisation number. */
export const storedOrgIdSchema = Joi.number()
  .strict()
  .integer()
  .min(1)
  .required()

export const reprocessingNationSchema = Joi.string().valid(
  NATION.ENGLAND,
  NATION.WALES,
  NATION.SCOTLAND,
  NATION.NORTHERN_IRELAND
)

export const organisationInsertSchema = Joi.object({
  accreditations: Joi.array()
    .items(accreditationSchema)
    .unique('accreditationNumber', { ignoreUndefined: true })
    .optional(),
  businessType: Joi.string()
    .valid(
      BUSINESS_TYPE.INDIVIDUAL,
      BUSINESS_TYPE.UNINCORPORATED,
      BUSINESS_TYPE.PARTNERSHIP
    )
    .optional(),
  companyDetails: companyDetailsSchema.required(),
  formSubmission: formSubmissionSchema.required(),
  id: idSchema,
  linkedDefraOrganisation: linkedDefraOrganisationSchema.optional(),
  managementContactDetails: userSchema.optional(),
  orgId: storedOrgIdSchema,
  partnership: partnershipSchema.optional(),
  registrations: Joi.array()
    .items(registrationSchema)
    .unique('registrationNumber', { ignoreUndefined: true })
    .optional(),
  reprocessingNations: Joi.array().items(reprocessingNationSchema).optional(),
  status: Joi.string()
    .valid(...Object.values(ORGANISATION_STATUS))
    .forbidden(),
  submittedToRegulator: Joi.string()
    .valid(REGULATOR.EA, REGULATOR.NRW, REGULATOR.SEPA, REGULATOR.NIEA)
    .required(),
  submitterContactDetails: userSchema.required(),
  users: Joi.array().items(collatedUserSchema).default([]),
  wasteProcessingTypes: Joi.array()
    .items(
      Joi.string().valid(
        WASTE_PROCESSING_TYPE.REPROCESSOR,
        WASTE_PROCESSING_TYPE.EXPORTER
      )
    )
    .min(1)
    .required()
    .messages({
      'array.min': 'At least one waste processing type is required'
    })
})

const NON_UPDATABLE_FIELDS = ['id']

export const organisationReplaceSchema = organisationInsertSchema
  .fork(NON_UPDATABLE_FIELDS, (schema) => schema.forbidden())
  .fork(['status'], (schema) => schema.optional())
  .keys({
    schemaVersion: Joi.number()
      .required()
      .valid(PREVIOUS_SCHEMA_VERSION, CURRENT_SCHEMA_VERSION),
    registrations: Joi.array()
      .items(registrationUpdateSchema)
      .unique('registrationNumber', { ignoreUndefined: true })
      .default([])
      .custom(validateImmutableFields(['id'])),
    accreditations: Joi.array()
      .items(accreditationUpdateSchema)
      .unique('accreditationNumber', { ignoreUndefined: true })
      .default([])
      .custom(validateImmutableFields(['id']))
  })

/**
 * Schema for organisation documents read from the database. Refuses a document
 * whose orgId is not an organisation number, and ensures array fields are
 * never undefined by applying defaults. Allows all other fields through
 * unchanged - full validation is the responsibility of the write path.
 */
export const organisationReadSchema = Joi.object({
  orgId: storedOrgIdSchema,
  registrations: Joi.array().default([]),
  accreditations: Joi.array().default([]),
  users: Joi.array().default([])
}).unknown(true)
