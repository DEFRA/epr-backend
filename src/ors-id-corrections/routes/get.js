import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { correctionResponseSchema } from './response.schema.js'
import {
  correctionKeySchema,
  correctionPath,
  keyOf,
  noCorrection,
  refuseInvalidRequest,
  toResource
} from './resource.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { CorrectionKey, OrsIdCorrectionsRepository } from '../repository/port.js' */

export const orsIdCorrectionGet = {
  method: 'GET',
  path: correctionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      { params: correctionKeySchema, query: noQuerySchema },
      refuseInvalidRequest
    ),
    response: { status: { 200: correctionResponseSchema } }
  },
  /**
   * @param {HapiRequest & {
   *   orsIdCorrectionsRepository: OrsIdCorrectionsRepository
   *   params: Record<keyof CorrectionKey, string>
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { orsIdCorrectionsRepository, params } = request
    const correction = await orsIdCorrectionsRepository.find(keyOf(params))
    if (!correction) {
      throw noCorrection()
    }
    const resource = toResource(correction)
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
}
