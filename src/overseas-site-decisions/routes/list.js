import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { jsonApiResponse } from './json-api.js'
import { decisionsPath, toResource } from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OverseasSiteDecisionsRepository } from '../repository/port.js' */

/**
 * Every decision, by registration number and then by ORS ID. There are a few
 * hundred at most, so the collection is served whole.
 */
export const overseasSiteDecisionsList = {
  method: 'GET',
  path: decisionsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteDecisions]),
    tags: ['api', 'admin']
  },
  /**
   * @param {HapiRequest & {
   *   overseasSiteDecisionsRepository: OverseasSiteDecisionsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const decisions = await request.overseasSiteDecisionsRepository.list()
    return jsonApiResponse(
      h,
      { data: decisions.map(toResource), links: { self: decisionsPath } },
      StatusCodes.OK
    )
  }
}
