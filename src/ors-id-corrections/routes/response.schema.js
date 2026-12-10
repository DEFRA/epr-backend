import Joi from 'joi'

import { PREVIEW_RESOURCE_TYPE, RESOURCE_TYPE } from './resource.js'
import { orsIdChange } from './write.schema.js'

const selfLink = Joi.object({ self: Joi.string().required() })

const registration = {
  organisationNumber: Joi.string().required(),
  registrationNumber: Joi.string().required()
}

/** What became of one site, as the registration service says. */
const siteOutcome = Joi.object({
  siteId: Joi.number().integer().required(),
  previousOrsId: Joi.string().allow(null).required(),
  orsId: Joi.string().required(),
  outcome: Joi.string().required()
})

/**
 * A correction as a JSON:API resource object. `changes` keeps the order the
 * correction was made in, and `sites` the registration service's order.
 */
const correctionResource = Joi.object({
  type: Joi.valid(RESOURCE_TYPE).required(),
  id: Joi.string().required(),
  links: selfLink.required(),
  attributes: Joi.object({
    ...registration,
    changes: Joi.array().items(orsIdChange).required(),
    sites: Joi.array().items(siteOutcome).required(),
    correctedBy: Joi.object({
      id: Joi.string().required(),
      email: Joi.string().required(),
      name: Joi.string()
    }).required(),
    correctedAt: Joi.string().isoDate().required()
  }).required()
})

/** The document that holds one correction. */
export const correctionResponseSchema = Joi.object({
  data: correctionResource.required(),
  links: selfLink.required()
})

/** The document that holds every correction, by registration number. */
export const correctionsResponseSchema = Joi.object({
  data: Joi.array().items(correctionResource).required(),
  links: selfLink.required()
})

/**
 * The document that says what a correction would change. A preview is not
 * kept, so it has no address. `sites` keeps the registration service's order.
 */
export const previewResponseSchema = Joi.object({
  data: Joi.object({
    type: Joi.valid(PREVIEW_RESOURCE_TYPE).required(),
    id: Joi.string().required(),
    attributes: Joi.object({
      ...registration,
      changed: Joi.boolean().required(),
      sites: Joi.array().items(siteOutcome).required()
    }).required()
  }).required()
})
