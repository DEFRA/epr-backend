import Joi from 'joi'

import { decisionKey } from './resource.js'
import { isSameCopy } from '../domain/counterpart.js'

/** @import { CounterpartCopy } from '../repository/port.js' */

const text = Joi.string().min(1)

export const counterpartCopy = Joi.object({
  year: Joi.number().integer().required(),
  applicationReference: text,
  siteId: Joi.number().integer().required()
}).label('CounterpartCopy')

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
  .label('Counterpart')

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

/**
 * The attributes the server sets: who decided and when, and what applying the
 * registration's changes did.
 */
export const SERVER_SET_ATTRIBUTES = ['decidedBy', 'decidedAt', 'application']

/**
 * The attributes a change cannot set: those that name the site, and those the
 * server sets.
 */
export const UNCHANGEABLE_ATTRIBUTES = [
  ...Object.keys(decisionKey),
  ...SERVER_SET_ATTRIBUTES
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
      ...readOnly(SERVER_SET_ATTRIBUTES)
    })
      .label('CreateDecisionAttributes')
      .required()
  })
    .label('CreateDecisionResource')
    .required()
}).label('CreateDecisionDocument')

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
      .label('ChangeDecisionAttributes')
      .required()
  })
    .label('ChangeDecisionResource')
    .required()
}).label('ChangeDecisionDocument')
