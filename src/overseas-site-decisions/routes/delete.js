import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { jsonApiFailure } from './json-api.js'
import {
  decisionKeySchema,
  decisionPath,
  refuseInvalidKey
} from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OverseasSiteDecisionsRepository } from '../repository/port.js' */

export const overseasSiteDecisionDelete = {
  method: 'DELETE',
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
    const { removed } = await overseasSiteDecisionsRepository.remove({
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
