import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { jsonApiResponse } from '#common/json-api/json-api.js'
import { noQuerySchema } from '#common/json-api/refusals.js'
import { flagsResponseSchema } from './response.schema.js'
import { flagsPath, refuseInvalidRequest, toResource } from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OverseasSiteInvestigationFlagsRepository } from '../repository/port.js' */

/**
 * Every flag, by registration number and then by ORS ID. There are a few
 * hundred at most, so the collection is served whole.
 */
export const overseasSiteInvestigationFlagsList = {
  method: 'GET',
  path: flagsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    validate: { query: noQuerySchema, failAction: refuseInvalidRequest },
    response: { status: { 200: flagsResponseSchema } }
  },
  /**
   * @param {HapiRequest & {
   *   overseasSiteInvestigationFlagsRepository: OverseasSiteInvestigationFlagsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const flags = await request.overseasSiteInvestigationFlagsRepository.list()
    return jsonApiResponse(
      h,
      { data: flags.map(toResource), links: { self: flagsPath } },
      StatusCodes.OK
    )
  }
}
