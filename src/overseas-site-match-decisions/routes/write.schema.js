import Joi from 'joi'

import { optionalDocumentMembers, readOnly } from '#common/json-api/refusals.js'
import { overseasSiteKey } from '#common/validation/overseas-site-key.js'
import { isSameCopy } from '../domain/counterpart.js'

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

const counterpart = Joi.array().items(counterpartCopy).unique(areSameCopy)

/** An empty reason means the person gave none. */
const reason = Joi.string().allow('')

/** The attributes the server sets when it records who decided and when. */
export const DECISION_MAKER_ATTRIBUTES = ['decidedBy', 'decidedAt']

/**
 * The attributes a change cannot set: those that name the site, and who
 * decided and when.
 */
export const UNCHANGEABLE_ATTRIBUTES = [
  ...Object.keys(overseasSiteKey),
  ...DECISION_MAKER_ATTRIBUTES
]

/** The JSON:API document that creates a decision. */
export const createDocumentSchema = Joi.object({
  ...optionalDocumentMembers,
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.any(),
    meta: Joi.object(),
    attributes: Joi.object({
      ...overseasSiteKey,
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
