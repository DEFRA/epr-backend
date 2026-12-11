import Joi from 'joi'

import { PREVIEW_RESOURCE_TYPE, RESOURCE_TYPE } from './resource.js'
import { orsIdChange } from './write.schema.js'

const selfLink = Joi.object({ self: Joi.string().required() })

const registration = {
  organisationNumber: Joi.string().required(),
  registrationNumber: Joi.string().required()
}

const person = Joi.object({
  id: Joi.string().required(),
  email: Joi.string().required(),
  name: Joi.string()
})

/** A problem the registration service names. */
const problem = Joi.object({
  code: Joi.string().required(),
  detail: Joi.string(),
  orsIds: Joi.array().items(Joi.string())
})

/**
 * What the registration service says it did, or with a dry run would do. Each
 * list keeps the registration service's order.
 */
const result = Joi.object({
  pairs: Joi.array()
    .items(
      Joi.object({
        from: Joi.string().required(),
        to: Joi.string().required(),
        outcome: Joi.string().required(),
        years: Joi.array().items(Joi.number().integer()).required()
      })
    )
    .required(),
  released: Joi.array().items(Joi.string()).required(),
  warnings: Joi.array().items(problem).required(),
  applications: Joi.array()
    .items(
      Joi.object({
        year: Joi.number().integer().required(),
        applicationReference: Joi.string(),
        accreditationNumber: Joi.string()
      })
    )
    .required()
})

/** What every correction holds, whatever its status. */
const correctionSent = {
  ...registration,
  changes: Joi.array().items(orsIdChange).required(),
  correctedBy: person.required(),
  correctedAt: Joi.string().isoDate().required()
}

/** Changes sent whose outcome is not known. */
const pendingAttributes = Joi.object({
  ...correctionSent,
  status: Joi.valid('pending').required()
})

/** Changes the registration service applied, and what it says it did. */
const correctedAttributes = Joi.object({
  ...correctionSent,
  status: Joi.valid('corrected').required(),
  result: result.required()
})

/**
 * A correction as a JSON:API resource object, whose attributes its status
 * decides. `changes` keeps the order the correction was made in.
 */
const correctionResource = Joi.object({
  type: Joi.valid(RESOURCE_TYPE).required(),
  id: Joi.string().required(),
  links: selfLink.required(),
  attributes: Joi.alternatives()
    .try(pendingAttributes, correctedAttributes)
    .required()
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
 * kept, so it has no address.
 */
export const previewResponseSchema = Joi.object({
  data: Joi.object({
    type: Joi.valid(PREVIEW_RESOURCE_TYPE).required(),
    id: Joi.string().required(),
    attributes: Joi.object({
      ...registration,
      result: result.required()
    }).required()
  }).required()
})
