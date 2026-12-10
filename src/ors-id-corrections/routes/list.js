import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { correctionsResponseSchema } from './response.schema.js'
import {
  correctionsPath,
  refuseInvalidRequest,
  toResource
} from './resource.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OrsIdCorrectionsRepository } from '../repository/port.js' */

/**
 * Every correction, by registration number. There is at most one for each
 * exporter registration, so the collection is served whole.
 */
export const orsIdCorrectionsList = {
  method: 'GET',
  path: correctionsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi({ query: noQuerySchema }, refuseInvalidRequest),
    response: { status: { 200: correctionsResponseSchema } }
  },
  /**
   * @param {HapiRequest & {
   *   orsIdCorrectionsRepository: OrsIdCorrectionsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const corrections = await request.orsIdCorrectionsRepository.list()
    return jsonApiResponse(
      h,
      { data: corrections.map(toResource), links: { self: correctionsPath } },
      StatusCodes.OK
    )
  }
}
