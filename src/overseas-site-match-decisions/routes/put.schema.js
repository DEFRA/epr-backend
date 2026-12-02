import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from './json-api.js'

/** @import { ValidationError } from 'joi' */

const text = Joi.string().min(1)

export const siteAsSeen = {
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

export const counterpartCopy = Joi.object({
  ...siteAsSeen,
  year: Joi.number().integer().required(),
  applicationReference: text,
  siteId: Joi.number().integer().required(),
  orsId: text
})

/** @typedef {{ year: number, applicationReference?: string, siteId: number }} CopyName */

/**
 * Whether two copies are on the same application and so are one copy. Joi
 * compares the items even when one is not a copy, which the item schema has
 * already refused.
 *
 * @param {CopyName | null} a
 * @param {CopyName | null} b
 */
const isSameCopy = (a, b) =>
  a !== null &&
  b !== null &&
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
 * The JSON Pointer to a value in the request document.
 *
 * @param {(string | number)[]} path
 */
const pointerTo = (path) =>
  path
    .map(
      (token) => `/${String(token).replaceAll('~', '~0').replaceAll('/', '~1')}`
    )
    .join('')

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
    StatusCodes.BAD_REQUEST,
    details.map(({ message, path }) => ({
      code: 'invalid-value',
      title: 'A value in the document is not valid',
      detail: message,
      source: { pointer: pointerTo(path) }
    }))
  )
}
