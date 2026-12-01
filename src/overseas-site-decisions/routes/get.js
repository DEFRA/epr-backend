import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { jsonApiFailure, jsonApiResponse } from './json-api.js'
import {
  decisionKeySchema,
  decisionPath,
  refuseInvalidKey,
  toResource
} from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OverseasSiteDecisionsRepository } from '../repository/port.js' */

export const overseasSiteDecisionGet = {
  method: 'GET',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteDecisions]),
    tags: ['api', 'admin'],
    validate: { params: decisionKeySchema, failAction: refuseInvalidKey }
  },
  /**
   * @param {HapiRequest & {
   *   overseasSiteDecisionsRepository: OverseasSiteDecisionsRepository
   *   params: { registrationNumber: string, orsId: string }
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { overseasSiteDecisionsRepository, params } = request
    const decision = await overseasSiteDecisionsRepository.find({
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
