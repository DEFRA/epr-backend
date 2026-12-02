import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { noQuerySchema } from '#common/json-api/refusals.js'
import {
  overseasSiteKeySchema,
  toOverseasSiteKey
} from '#common/validation/overseas-site-key.js'
import { decisionPath, noDecision, refuseInvalidRequest } from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { DecisionKey, OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

export const overseasSiteMatchDecisionDelete = {
  method: 'DELETE',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    validate: {
      params: overseasSiteKeySchema,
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
    const { removed } = await overseasSiteMatchDecisionsRepository.remove(
      toOverseasSiteKey(params)
    )
    if (!removed) {
      throw noDecision()
    }
    return h.response().code(StatusCodes.NO_CONTENT)
  }
}
