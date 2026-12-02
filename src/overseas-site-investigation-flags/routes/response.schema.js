import Joi from 'joi'

import { RESOURCE_TYPE } from './resource.js'

const selfLink = Joi.object({ self: Joi.string().required() })

/** A flag as a JSON:API resource object. */
const flagResource = Joi.object({
  type: Joi.valid(RESOURCE_TYPE).required(),
  id: Joi.string().required(),
  links: selfLink.required(),
  attributes: Joi.object({
    organisationNumber: Joi.string().required(),
    registrationNumber: Joi.string().required(),
    orsId: Joi.string().required(),
    note: Joi.string().required(),
    flaggedBy: Joi.object({
      id: Joi.string().required(),
      email: Joi.string().required(),
      name: Joi.string()
    }).required(),
    flaggedAt: Joi.string().isoDate().required()
  }).required()
})

/** The document that holds one flag. */
export const flagResponseSchema = Joi.object({
  data: flagResource.required(),
  links: selfLink.required()
})

/** The document that holds every flag, by registration number then ORS ID. */
export const flagsResponseSchema = Joi.object({
  data: Joi.array().items(flagResource).required(),
  links: selfLink.required()
})
