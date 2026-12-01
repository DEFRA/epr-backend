import Joi from 'joi'

import { orsIdKey } from '#common/validation/overseas-site-schema.js'
import { REGISTRATION_NUMBER_PATTERN } from '#domain/organisations/numbers.js'
import { jsonApiFailure } from './json-api.js'

/** @import { DecisionKey, OverseasSiteDecision } from '../repository/port.js' */

export const RESOURCE_TYPE = 'overseasSiteDecisions'

export const decisionsPath = '/overseas-site-decisions'

export const decisionPath = `${decisionsPath}/{registrationNumber}/{orsId}`

/** @param {DecisionKey} key */
const idOf = ({ registrationNumber, orsId }) => `${registrationNumber}/${orsId}`

/** @param {DecisionKey} key */
export const addressOf = (key) => `${decisionsPath}/${idOf(key)}`

/**
 * The decision as a JSON:API resource object.
 *
 * @param {OverseasSiteDecision} decision
 */
export const toResource = ({ decidedAt, ...attributes }) => ({
  type: RESOURCE_TYPE,
  id: idOf(attributes),
  links: { self: addressOf(attributes) },
  attributes: { ...attributes, decidedAt: decidedAt.toISOString() }
})

/** The path that names a 2026 overseas site. */
export const decisionKeySchema = Joi.object({
  registrationNumber: Joi.string()
    .pattern(REGISTRATION_NUMBER_PATTERN)
    .required(),
  orsId: orsIdKey.required()
})

/**
 * Refuses a path that names no 2026 overseas site.
 *
 * @param {unknown} _request
 * @param {unknown} _h
 * @param {Error | undefined} error
 */
export const refuseInvalidKey = (_request, _h, error) => {
  throw jsonApiFailure(400, [
    {
      code: 'invalid-path',
      title: 'The path does not name a 2026 overseas site',
      detail: error?.message
    }
  ])
}
