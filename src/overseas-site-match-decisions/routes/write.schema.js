import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from './json-api.js'
import { decisionKey } from './resource.js'

/** @import { ValidationError } from 'joi' */

const text = Joi.string().min(1)

/** Text the registration may leave blank, which the admin UI records as `''`. */
const blankableText = Joi.string().allow('')

export const siteAsSeen = {
  name: blankableText.required(),
  packagingWasteCategory: blankableText.required(),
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

const counterpart = Joi.array().items(counterpartCopy).unique(isSameCopy)

/** An empty reason means the person gave none. */
const reason = Joi.string().allow('')

/**
 * The attributes a client may send but never set. The handler refuses them,
 * so they are let through here.
 */
const readOnly = (/** @type {readonly string[]} */ names) =>
  Object.fromEntries(names.map((name) => [name, Joi.any()]))

/** The attributes the server sets when it records who decided and when. */
export const DECISION_MAKER_ATTRIBUTES = ['decidedBy', 'decidedAt']

/**
 * The attributes a change cannot set: those that name the site, and who
 * decided and when.
 */
export const UNCHANGEABLE_ATTRIBUTES = [
  ...Object.keys(decisionKey),
  ...DECISION_MAKER_ATTRIBUTES
]

/** Members JSON:API lets any request document carry, which the server ignores. */
const optionalDocumentMembers = { meta: Joi.object(), jsonapi: Joi.object() }

/** The JSON:API document that creates a decision. */
export const createDocumentSchema = Joi.object({
  ...optionalDocumentMembers,
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.any(),
    meta: Joi.object(),
    attributes: Joi.object({
      ...decisionKey,
      site: Joi.object(siteAsSeen).required(),
      counterpart: counterpart.required(),
      reason: reason.default(''),
      ...readOnly(DECISION_MAKER_ATTRIBUTES)
    }).required()
  }).required()
})

/** The JSON:API document that changes a decision, naming only what changes. */
export const changeDocumentSchema = Joi.object({
  ...optionalDocumentMembers,
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.string().required(),
    meta: Joi.object(),
    attributes: Joi.object({
      site: Joi.object(siteAsSeen),
      counterpart,
      reason,
      ...readOnly(UNCHANGEABLE_ATTRIBUTES)
    })
      .min(1)
      .with('counterpart', ['site', 'reason'])
      .required()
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
