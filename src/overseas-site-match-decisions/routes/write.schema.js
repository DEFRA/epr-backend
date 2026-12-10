import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from '#common/helpers/json-api.js'
import { decisionKey } from './resource.js'
import { isSameCopy } from '../domain/counterpart.js'

/** @import { ValidationError } from 'joi' */
/** @import { CounterpartCopy } from '../repository/port.js' */

const text = Joi.string().min(1)

export const counterpartCopy = Joi.object({
  year: Joi.number().integer().required(),
  applicationReference: text,
  siteId: Joi.number().integer().required()
})

/**
 * Joi compares the items even when one is not a copy, which the item schema
 * has already refused.
 *
 * @param {CounterpartCopy | null} a
 * @param {CounterpartCopy | null} b
 */
const areSameCopy = (a, b) => a !== null && b !== null && isSameCopy(a, b)

/** Null means not decided yet: the site needs investigating. */
const counterpart = Joi.array()
  .items(counterpartCopy)
  .unique(areSameCopy)
  .allow(null)

/**
 * An empty reason means the person gave none. A site that needs investigating
 * needs a reason that says what.
 */
const reason = Joi.when('counterpart', {
  is: null,
  then: Joi.string().pattern(/\S/).required(),
  otherwise: Joi.string().allow('')
})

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
      counterpart,
      reason,
      ...readOnly(UNCHANGEABLE_ATTRIBUTES)
    })
      .min(1)
      .with('counterpart', 'reason')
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
