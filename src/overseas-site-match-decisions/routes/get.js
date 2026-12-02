import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { jsonApiFailure, jsonApiResponse } from './json-api.js'
import { decisionResponseSchema } from './response.schema.js'
import {
  decisionKeySchema,
  decisionPath,
  noQuerySchema,
  refuseInvalidRequest,
  toResource
} from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { DecisionKey, OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

export const overseasSiteMatchDecisionGet = {
  method: 'GET',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    validate: {
      params: decisionKeySchema,
      query: noQuerySchema,
      failAction: refuseInvalidRequest
    },
    response: { status: { 200: decisionResponseSchema } }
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
    const decision = await overseasSiteMatchDecisionsRepository.find({
      organisationNumber: toOrganisationNumber(params.organisationNumber),
      registrationNumber: toRegistrationNumber(params.registrationNumber),
      orsId: params.orsId
    })
    if (!decision) {
      throw jsonApiFailure(StatusCodes.NOT_FOUND, [
        {
          code: 'no-decision',
          title: 'No decision has been recorded for this overseas site'
        }
      ])
    }
    const resource = toResource(decision)
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
}
