import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  flagKeySchema,
  flagPath,
  keyOf,
  noFlag,
  noQuerySchema,
  refuseInvalidRequest
} from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { FlagKey, OverseasSiteInvestigationFlagsRepository } from '../repository/port.js' */

export const overseasSiteInvestigationFlagDelete = {
  method: 'DELETE',
  path: flagPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    validate: {
      params: flagKeySchema,
      query: noQuerySchema,
      failAction: refuseInvalidRequest
    }
  },
  /**
   * @param {HapiRequest & {
   *   overseasSiteInvestigationFlagsRepository: OverseasSiteInvestigationFlagsRepository
   *   params: Record<keyof FlagKey, string>
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { overseasSiteInvestigationFlagsRepository, params } = request
    const { removed } = await overseasSiteInvestigationFlagsRepository.remove(
      keyOf(params)
    )
    if (!removed) {
      throw noFlag()
    }
    return h.response().code(StatusCodes.NO_CONTENT)
  }
}
