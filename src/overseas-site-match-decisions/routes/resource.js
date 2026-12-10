import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { orsIdKey } from '#common/validation/overseas-site-schema.js'
import {
  ORGANISATION_NUMBER_PATTERN,
  REGISTRATION_NUMBER_PATTERN,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  failedPartOf,
  jsonApiFailure,
  unsupportedQuery,
  validationFailureOf
} from '#common/helpers/json-api.js'

/** @import { ValidationFailure } from '#common/helpers/json-api.js' */
/** @import { DecisionKey, OverseasSiteMatchDecision } from '../repository/port.js' */

export const RESOURCE_TYPE = 'overseasSiteMatchDecisions'

export const decisionsPath = '/overseas-site-match-decisions'

/**
 * The address of a site's decision. It takes placeholders too, to give the
 * route's path.
 *
 * @param {Record<keyof DecisionKey, string>} key
 */
export const addressOf = ({ organisationNumber, registrationNumber, orsId }) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/overseas-sites/${orsId}/match-decision`

export const decisionPath = addressOf({
  organisationNumber: '{organisationNumber}',
  registrationNumber: '{registrationNumber}',
  orsId: '{orsId}'
})

/** @param {DecisionKey} key */
export const idOf = ({ organisationNumber, registrationNumber, orsId }) =>
  `${organisationNumber}/${registrationNumber}/${orsId}`

/**
 * The decision as a JSON:API resource object.
 *
 * @param {OverseasSiteMatchDecision} decision
 */
export const toResource = (decision) => ({
  type: RESOURCE_TYPE,
  id: idOf(decision),
  links: { self: addressOf(decision) },
  attributes: {
    organisationNumber: decision.organisationNumber,
    registrationNumber: decision.registrationNumber,
    orsId: decision.orsId,
    counterpart: decision.counterpart,
    reason: decision.reason,
    decidedBy: decision.decidedBy,
    decidedAt: decision.decidedAt.toISOString()
  }
})

/** The values that name a 2026 overseas site. */
export const decisionKey = {
  organisationNumber: Joi.string()
    .pattern(ORGANISATION_NUMBER_PATTERN)
    .required(),
  registrationNumber: Joi.string()
    .pattern(REGISTRATION_NUMBER_PATTERN)
    .required(),
  orsId: orsIdKey.required()
}

/** The path that names a 2026 overseas site. */
export const decisionKeySchema = Joi.object(decisionKey)

/**
 * The key of the site that values from outside name, once they are valid.
 *
 * @param {Record<keyof DecisionKey, string>} values
 * @returns {DecisionKey}
 */
export const keyOf = ({ organisationNumber, registrationNumber, orsId }) => ({
  organisationNumber: toOrganisationNumber(organisationNumber),
  registrationNumber: toRegistrationNumber(registrationNumber),
  orsId
})

/** The failure for a site with no decision. */
export const noDecision = () =>
  jsonApiFailure(StatusCodes.NOT_FOUND, [
    {
      code: 'no-decision',
      title: 'No decision has been recorded for this overseas site'
    }
  ])

/** @param {ValidationFailure} failure */
const invalidKey = (failure) =>
  jsonApiFailure(StatusCodes.BAD_REQUEST, [
    {
      code: 'invalid-path',
      title: 'The path does not name a 2026 overseas site',
      detail: failure.message
    }
  ])

/**
 * Refuses a request that carries a query parameter, or whose path names no
 * 2026 overseas site.
 *
 * @param {unknown} _request
 * @param {unknown} _h
 * @param {Error | undefined} error
 */
export const refuseInvalidRequest = (_request, _h, error) => {
  const failure = validationFailureOf(error)
  throw failedPartOf(failure) === 'query'
    ? unsupportedQuery(failure)
    : invalidKey(failure)
}
