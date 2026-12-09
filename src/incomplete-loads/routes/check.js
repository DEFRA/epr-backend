import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { jsonApiResponse, negotiateJsonApi } from '#common/helpers/json-api.js'
import {
  accreditationPath,
  registrationPath
} from '#routes/organisations/natural-keys.js'
import { hasIncompleteLoads } from '../application/incomplete-rows.js'
import {
  checkResponseSchema,
  refuseInvalidPath,
  toResource
} from './resource.js'
import { atStreamKeys } from './stream.js'

/**
 * @import { HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { StreamRequest } from './stream.js'
 */

const checkGet = {
  method: 'GET',
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    ext: { onPreAuth: { method: negotiateJsonApi } },
    validate: { failAction: refuseInvalidPath },
    response: { status: { [StatusCodes.OK]: checkResponseSchema } }
  },
  /**
   * @param {StreamRequest} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { ledgerId } = request.app
    const resource = toResource(
      ledgerId,
      await hasIncompleteLoads(request, ledgerId)
    )
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
}

export const incompleteLoadsChecks = [
  atStreamKeys(checkGet, `${registrationPath}/incomplete-loads/{year}`, {
    accredited: false
  }),
  atStreamKeys(checkGet, `${accreditationPath}/incomplete-loads`, {
    accredited: true
  })
]
