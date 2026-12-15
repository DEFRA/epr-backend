import Joi from 'joi'

import {
  accreditationStatusSchema,
  registrationStatusSchema
} from '#common/validation/organisation-enum-schemas.js'

/** The status a registration moved to. */
export const registrationStatusChangeResponseSchema = Joi.object({
  status: registrationStatusSchema.required()
}).label('RegistrationStatusChange')

/** The status an accreditation moved to. */
export const accreditationStatusChangeResponseSchema = Joi.object({
  status: accreditationStatusSchema.required()
}).label('AccreditationStatusChange')
