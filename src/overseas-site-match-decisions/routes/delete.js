import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { jsonApiFailure } from './json-api.js'
import {
  decisionKeySchema,
  decisionPath,
  noQuerySchema,
  refuseInvalidRequest
} from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { DecisionKey, OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

export const overseasSiteMatchDecisionDelete = {
  method: 'DELETE',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    validate: {
      params: decisionKeySchema,
      query: noQuerySchema,
      failAction: refuseInvalidRequest
    }
  },
  /**
   * @param {HapiRequest & {
   *   overseasSiteMatchDecisionsRepository: OverseasSiteMatchDecisionsRepository
   *   params: Record<keyof DecisionKey, string>
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { overseasSiteMatchDecisionsRepository, params } = request
    const { removed } = await overseasSiteMatchDecisionsRepository.remove({
      organisationNumber: toOrganisationNumber(params.organisationNumber),
      registrationNumber: toRegistrationNumber(params.registrationNumber),
      orsId: params.orsId
    })
    if (!removed) {
      throw jsonApiFailure(StatusCodes.NOT_FOUND, [
        {
          code: 'no-decision',
          title: 'No decision has been recorded for this overseas site'
        }
      ])
    }
    return h.response().code(StatusCodes.NO_CONTENT)
  }
}
