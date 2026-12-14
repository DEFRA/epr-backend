import Joi from 'joi'

/** The status a registration or accreditation moved to. */
export const statusChangeResponseSchema = Joi.object({
  status: Joi.string().required()
}).label('StatusChange')
