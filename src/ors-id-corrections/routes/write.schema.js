import Joi from 'joi'

import { orsIdKey } from '#common/validation/overseas-site-schema.js'
import { correctionKey } from './resource.js'

/** @import { OrsIdChange } from '../repository/port.js' */

export const siteCopy = Joi.object({
  year: Joi.number().integer().required(),
  applicationReference: Joi.string().min(1),
  siteId: Joi.number().integer().required()
})

/**
 * The copy's current ORS ID is taken as the copy holds it, malformed or not,
 * so that a malformed one can be corrected. A `null` new ORS ID asks the
 * registration service to give the copy a new one.
 */
export const orsIdChange = Joi.object({
  copy: siteCopy.required(),
  currentOrsId: Joi.string().required(),
  newOrsId: orsIdKey.allow(null).required()
})

/**
 * A change as a client may ask for it. A copy with no ORS ID is let through,
 * so the handler can refuse it with a reason.
 */
const askedChange = orsIdChange.keys({
  currentOrsId: Joi.string().allow(null).required()
})

/**
 * Joi compares the items even when one has no copy, which the item schema
 * has already refused.
 *
 * @param {Partial<OrsIdChange> | null} a
 * @param {Partial<OrsIdChange> | null} b
 */
const changeTheSameCopy = (a, b) => {
  const first = a?.copy
  const second = b?.copy
  if (first === undefined || second === undefined) {
    return false
  }
  return (
    first.year === second.year &&
    first.applicationReference === second.applicationReference &&
    first.siteId === second.siteId
  )
}

/** A registration's changes, at most one for each copy. */
const changes = Joi.array().items(askedChange).min(1).unique(changeTheSameCopy)

/** The attributes the server sets when it records who corrected and when. */
export const CORRECTOR_ATTRIBUTES = ['correctedBy', 'correctedAt']

/** Members JSON:API lets any request document carry, which the server ignores. */
const optionalDocumentMembers = {
  meta: Joi.object(),
  jsonapi: Joi.object()
}

/**
 * The JSON:API document that corrects a registration, or asks what that would
 * change. The handler refuses a client's id and the attributes that say who
 * corrected and when, so they are let through here.
 */
export const correctionDocumentSchema = Joi.object({
  ...optionalDocumentMembers,
  data: Joi.object({
    type: Joi.string().required(),
    id: Joi.any(),
    meta: Joi.object(),
    attributes: Joi.object({
      ...correctionKey,
      changes: changes.required(),
      ...Object.fromEntries(
        CORRECTOR_ATTRIBUTES.map((name) => [name, Joi.any()])
      )
    }).required()
  }).required()
})
