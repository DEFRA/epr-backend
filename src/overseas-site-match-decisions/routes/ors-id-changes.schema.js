import Joi from 'joi'

import { orsIdKey } from '#common/validation/overseas-site-schema.js'
import {
  ORGANISATION_NUMBER_PATTERN,
  REGISTRATION_NUMBER_PATTERN
} from '#domain/organisations/numbers.js'
import { counterpartCopy } from './write.schema.js'
import { PREVIEW_TYPE } from './resource.js'

/** @import { OrsIdChange } from './ors-id-changes.js' */

/** The values that name a registration. */
const registrationKey = {
  organisationNumber: Joi.string()
    .pattern(ORGANISATION_NUMBER_PATTERN)
    .required(),
  registrationNumber: Joi.string()
    .pattern(REGISTRATION_NUMBER_PATTERN)
    .required()
}

/**
 * The copy's current ORS ID is taken as the copy holds it, malformed or not,
 * so that a malformed one can be corrected. A `null` new ORS ID asks the
 * registration service to give the copy a new one.
 */
export const orsIdChange = Joi.object({
  copy: counterpartCopy.required(),
  currentOrsId: Joi.string().required(),
  newOrsId: orsIdKey.allow(null).required()
}).label('OrsIdChange')

/**
 * A change as a client may ask for it. A copy with no ORS ID is let through,
 * so the handler can refuse it with a reason.
 */
const askedChange = orsIdChange
  .keys({
    currentOrsId: Joi.string().allow(null).required()
  })
  .label('AskedOrsIdChange')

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
const changes = Joi.array()
  .items(askedChange)
  .min(1)
  .unique(changeTheSameCopy)
  .label('AskedOrsIdChanges')

/** The attributes the server sets when it records who applied and when. */
export const APPLIER_ATTRIBUTES = ['appliedBy', 'appliedAt']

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
      ...registrationKey,
      changes: changes.required(),
      ...Object.fromEntries(APPLIER_ATTRIBUTES.map((name) => [name, Joi.any()]))
    })
      .label('CorrectionAttributes')
      .required()
  })
    .label('CorrectionResource')
    .required()
}).label('CorrectionDocument')

/** A problem the registration service names. */
export const problem = Joi.object({
  code: Joi.string().required(),
  detail: Joi.string(),
  orsIds: Joi.array().items(Joi.string())
}).label('Problem')

/** What the registration service did with one pair. */
export const pairOutcome = Joi.object({
  from: Joi.string().required(),
  to: Joi.string().required(),
  outcome: Joi.string().required(),
  years: Joi.array()
    .items(Joi.number().integer())
    .label('PairOutcomeYears')
    .required()
}).label('PairOutcome')

/**
 * What the registration service says it did with a request, apart from the
 * pairs, or with a dry run would do. Each list keeps the registration
 * service's order.
 */
const answer = {
  released: Joi.array().items(Joi.string()).required(),
  warnings: Joi.array().items(problem).required(),
  applications: Joi.array()
    .items(
      Joi.object({
        year: Joi.number().integer().required(),
        applicationReference: Joi.string(),
        accreditationNumber: Joi.string()
      }).label('OrsIdApplication')
    )
    .required()
}

/** What the registration service says it did, or with a dry run would do. */
const result = Joi.object({
  pairs: Joi.array().items(pairOutcome).required(),
  ...answer
}).label('OrsIdChangeResult')

/**
 * The registration service's answer to an apply, which is not kept: the
 * request's ID, and what it did beyond the pairs each site's record holds.
 */
export const applyMetaSchema = Joi.object({
  requestId: Joi.string().required(),
  ...answer
}).label('ApplyMeta')

/**
 * The document that says what a correction would change. A preview is not
 * kept, so it has no address.
 */
export const previewResponseSchema = Joi.object({
  data: Joi.object({
    type: Joi.valid(PREVIEW_TYPE).label('PreviewResourceType').required(),
    id: Joi.string().required(),
    attributes: Joi.object({
      organisationNumber: Joi.string().required(),
      registrationNumber: Joi.string().required(),
      result: result.required()
    })
      .label('PreviewAttributes')
      .required()
  })
    .label('PreviewResource')
    .required()
}).label('PreviewDocument')
