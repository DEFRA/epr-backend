import Joi from 'joi'

import {
  COMPLETION_RESOURCE_TYPE,
  PREVIEW_RESOURCE_TYPE,
  RESOURCE_TYPE
} from './resource.js'
import { orsIdChange, siteCopy } from './write.schema.js'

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

const person = Joi.object({
  id: Joi.string().required(),
  email: Joi.string().required(),
  name: Joi.string()
})

/** A change, with the ORS ID its copy had before the change was sent. */
const recordedChange = orsIdChange.keys({
  previousOrsId: Joi.string().allow(null).required()
})

/** What every correction holds, whatever its status. */
const correctionSent = {
  ...registration,
  changes: Joi.array().items(recordedChange).required(),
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
  sites: Joi.array().items(siteOutcome).required()
})

/** Changes a person found in place by reading the registration service. */
const confirmedAttributes = Joi.object({
  ...correctionSent,
  status: Joi.valid('confirmed').required(),
  orsIdsFound: Joi.array()
    .items(
      Joi.object({
        copy: siteCopy.required(),
        orsId: Joi.string().required()
      })
    )
    .required(),
  confirmedBy: person.required(),
  confirmedAt: Joi.string().isoDate().required()
})

/**
 * A correction as a JSON:API resource object, whose attributes its status
 * decides. `changes` and `orsIdsFound` keep the order the correction was made
 * in, and `sites` the registration service's order.
 */
const correctionResource = Joi.object({
  type: Joi.valid(RESOURCE_TYPE).required(),
  id: Joi.string().required(),
  links: selfLink.required(),
  attributes: Joi.alternatives()
    .try(pendingAttributes, correctedAttributes, confirmedAttributes)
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

/**
 * The document that says what a completion did with a pending correction:
 * confirmed it, or removed it because the registration service holds none of
 * its changes. A completion is not kept, so it has no address.
 */
export const completionResponseSchema = Joi.object({
  data: Joi.object({
    type: Joi.valid(COMPLETION_RESOURCE_TYPE).required(),
    id: Joi.string().required(),
    attributes: Joi.object({
      ...registration,
      outcome: Joi.valid('confirmed', 'removed').required()
    }).required()
  }).required()
})
