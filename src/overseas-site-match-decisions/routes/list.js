import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { decisionsResponseSchema } from './response.schema.js'
import { decisionsPath, refuseInvalidRequest, toResource } from './resource.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

/**
 * Every decision, by registration number and then by ORS ID. There are a few
 * hundred at most, so the collection is served whole.
 */
export const overseasSiteMatchDecisionsList = {
  method: 'GET',
  path: decisionsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi({ query: noQuerySchema }, refuseInvalidRequest),
    response: { status: { 200: decisionsResponseSchema } }
  },
  /**
   * @param {HapiRequest & {
   *   overseasSiteMatchDecisionsRepository: OverseasSiteMatchDecisionsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const decisions = await request.overseasSiteMatchDecisionsRepository.list()
    return jsonApiResponse(
      h,
      { data: decisions.map(toResource), links: { self: decisionsPath } },
      StatusCodes.OK
    )
  }
}
