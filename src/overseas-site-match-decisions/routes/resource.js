import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from '#common/json-api/json-api.js'
import { refuseInvalidRequestOf } from '#common/json-api/refusals.js'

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

/** The failure for a site with no decision. */
export const noDecision = () =>
  jsonApiFailure(StatusCodes.NOT_FOUND, [
    {
      code: 'no-decision',
      title: 'No decision has been recorded for this overseas site'
    }
  ])

/**
 * Refuses a request that carries a query parameter, or whose path names no
 * 2026 overseas site.
 */
export const refuseInvalidRequest = refuseInvalidRequestOf(
  'The path does not name a 2026 overseas site'
)
