import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { decisionResponseSchema } from './response.schema.js'
import {
  decisionKeySchema,
  keyOf,
  decisionPath,
  noDecision,
  refuseInvalidRequest,
  toResource
} from './resource.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { DecisionKey, OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

export const overseasSiteMatchDecisionGet = {
  method: 'GET',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      { params: decisionKeySchema, query: noQuerySchema },
      refuseInvalidRequest
    ),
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
    const decision = await overseasSiteMatchDecisionsRepository.find(
      keyOf(params)
    )
    if (!decision) {
      throw noDecision()
    }
    const resource = toResource(decision)
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
}
