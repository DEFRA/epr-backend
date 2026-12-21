import Boom from '@hapi/boom'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import {
  jsonApiResponse,
  negotiateJsonApi,
  noQuerySchema,
  respondWithJsonApiErrors,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { ACCREDITATION_STATUS } from '#domain/organisations/model.js'
import { prnIssuingWindow } from '#packaging-recycling-notes/domain/issuing-window.js'
import {
  refuseInvalidRequest,
  toResource,
  windowResponseSchema
} from './resource.js'

/**
 * @import { RouteOptionsValidate } from '@hapi/hapi'
 * @import { HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { PrnKeyedRequest } from '../at-prn-keys.js'
 */

/**
 * The PRN issuing window of the accreditation it sits beside. Mounted by
 * `atPrnKeys`, so a year the registration holds no accreditation for is not
 * found.
 */
export const prnIssuingWindowGet = {
  method: 'GET',
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    ext: {
      onPreAuth: { method: negotiateJsonApi },
      onPreResponse: { method: respondWithJsonApiErrors }
    },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi({ query: noQuerySchema }, refuseInvalidRequest),
    response: { status: { [StatusCodes.OK]: windowResponseSchema } }
  },
  /**
   * @param {PrnKeyedRequest} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    // A cancelled accreditation's PRNs are refused whatever the date, so it
    // has no window (ADR 0064).
    if (
      request.app.accreditation.status.current ===
      ACCREDITATION_STATUS.CANCELLED
    ) {
      throw Boom.notFound('Accreditation cancelled')
    }
    const resource = toResource(
      request.params,
      prnIssuingWindow(request.params.year, new Date())
    )
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
}
