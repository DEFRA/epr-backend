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
import { decemberWasteDeclarationWindow } from '#packaging-recycling-notes/domain/december-waste-window.js'
import {
  refuseInvalidRequest,
  toResource,
  windowResponseSchema
} from './resource.js'

/**
 * @import { RouteOptionsValidate } from '@hapi/hapi'
 * @import { HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { DecemberWasteWindow } from '#packaging-recycling-notes/domain/december-waste-window.js'
 * @import { PrnKeyedRequest } from '../at-prn-keys.js'
 */

/**
 * The December waste declaration window of the accreditation it sits beside.
 * Mounted by `atPrnKeys`, so a year the registration holds no accreditation
 * for is not found.
 *
 * @param {{ decemberWaste: DecemberWasteWindow }} options
 */
export const decemberWasteDeclarationWindowGet = ({ decemberWaste }) => ({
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
      decemberWasteDeclarationWindow(
        request.params.year,
        new Date(),
        decemberWaste
      )
    )
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
})
