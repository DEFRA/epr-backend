import Joi from 'joi'

import { jsonApiFailure } from './json-api.js'

/** @import { ValidationError } from 'joi' */

const text = Joi.string().min(1)

const siteAsSeen = {
  name: text.required(),
  packagingWasteCategory: text.required(),
  address: Joi.object({
    line1: text,
    line2: text,
    townOrCity: text,
    stateOrRegion: text,
    postcode: text,
    country: text
  }).required()
}

const counterpartCopy = Joi.object({
  ...siteAsSeen,
  year: Joi.number().integer().required(),
  applicationReference: text,
  siteId: Joi.number().integer().required(),
  orsId: text
})

/**
 * Whether two copies are on the same application and so are one copy.
 *
 * @param {{ year: number, applicationReference?: string, siteId: number }} a
 * @param {{ year: number, applicationReference?: string, siteId: number }} b
 */
const isSameCopy = (a, b) =>
  a.year === b.year &&
  a.applicationReference === b.applicationReference &&
  a.siteId === b.siteId

/** The JSON:API document a person's decision arrives in. */
export const decisionDocumentSchema = Joi.object({
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.string().required(),
    attributes: Joi.object({
      site: Joi.object(siteAsSeen).required(),
      counterpart: Joi.array()
        .items(counterpartCopy)
        .unique(isSameCopy)
        .required(),
      reason: text
    }).required()
  }).required()
})

/**
 * Refuses a document that is not a decision, with an error for each value at
 * fault.
 *
 * @param {unknown} _request
 * @param {unknown} _h
 * @param {Error | undefined} error
 */
export const refuseInvalidDocument = (_request, _h, error) => {
  const details = /** @type {ValidationError} */ (error).details
  throw jsonApiFailure(
    400,
    details.map(({ message, path }) => ({
      code: 'invalid-value',
      title: 'A value in the document is not valid',
      detail: message,
      source: { pointer: `/${path.join('/')}` }
    }))
  )
}
