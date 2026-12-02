import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from './json-api.js'
import { flagKey } from './resource.js'

/** @import { ValidationError } from 'joi' */

/** The attributes the server sets when it records who flagged and when. */
export const FLAGGER_ATTRIBUTES = ['flaggedBy', 'flaggedAt']

/**
 * The attributes a client may send but never set. The handler refuses them,
 * so they are let through here.
 */
const readOnly = Object.fromEntries(
  FLAGGER_ATTRIBUTES.map((name) => [name, Joi.any()])
)

/** Members JSON:API lets any request document carry, which the server ignores. */
const optionalDocumentMembers = { meta: Joi.object(), jsonapi: Joi.object() }

/** The JSON:API document that creates a flag. */
export const createDocumentSchema = Joi.object({
  ...optionalDocumentMembers,
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.any(),
    meta: Joi.object(),
    attributes: Joi.object({
      ...flagKey,
      note: Joi.string().min(1).required(),
      ...readOnly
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
 * Refuses a document that is not a flag, with an error for each value at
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
