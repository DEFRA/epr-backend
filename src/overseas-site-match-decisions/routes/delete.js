import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { noQuerySchema, validatedByJoi } from '#common/helpers/json-api.js'
import {
  decisionKeySchema,
  keyOf,
  decisionPath,
  noDecision,
  refuseInvalidRequest
} from './resource.js'
import { noContentResponse } from '#common/helpers/documented-responses.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { DecisionKey, OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

export const overseasSiteMatchDecisionDelete = {
  method: 'DELETE',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    plugins: {
      'hapi-swagger': {
        responses: noContentResponse
      }
    },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      { params: decisionKeySchema, query: noQuerySchema },
      refuseInvalidRequest
    )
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
    const { removed } = await overseasSiteMatchDecisionsRepository.remove(
      keyOf(params)
    )
    if (!removed) {
      throw noDecision()
    }
    return h.response().code(StatusCodes.NO_CONTENT)
  }
}
