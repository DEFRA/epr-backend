import Joi from 'joi'

import {
  ACCREDITATION_STATUS,
  REGISTRATION_STATUS
} from '#domain/organisations/model.js'

/** The status a registration moved to. */
export const registrationStatusChangeResponseSchema = Joi.object({
  status: Joi.string()
    .valid(...Object.values(REGISTRATION_STATUS))
    .label('RegistrationStatus')
    .required()
}).label('RegistrationStatusChange')

/** The status an accreditation moved to. */
export const accreditationStatusChangeResponseSchema = Joi.object({
  status: Joi.string()
    .valid(...Object.values(ACCREDITATION_STATUS))
    .label('AccreditationStatus')
    .required()
}).label('AccreditationStatusChange')
