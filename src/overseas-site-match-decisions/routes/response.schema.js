import Joi from 'joi'

import { counterpartCopy, siteAsSeen } from './write.schema.js'
import { RESOURCE_TYPE } from './resource.js'

const selfLink = Joi.object({ self: Joi.string().required() })

/**
 * A decision as a JSON:API resource object. `counterpart` keeps the order the
 * decision was recorded in.
 */
const decisionResource = Joi.object({
  type: Joi.valid(RESOURCE_TYPE).required(),
  id: Joi.string().required(),
  links: selfLink.required(),
  attributes: Joi.object({
    organisationNumber: Joi.string().required(),
    registrationNumber: Joi.string().required(),
    orsId: Joi.string().required(),
    site: Joi.object(siteAsSeen).required(),
    counterpart: Joi.array().items(counterpartCopy).required(),
    reason: Joi.string().allow('').required(),
    decidedBy: Joi.object({
      id: Joi.string().required(),
      email: Joi.string().required(),
      name: Joi.string()
    }).required(),
    decidedAt: Joi.string().isoDate().required()
  }).required()
})

/** The document that holds one decision. */
export const decisionResponseSchema = Joi.object({
  data: decisionResource.required(),
  links: selfLink.required()
})

/** The document that holds every decision, by registration number then ORS ID. */
export const decisionsResponseSchema = Joi.object({
  data: Joi.array().items(decisionResource).required(),
  links: selfLink.required()
})
