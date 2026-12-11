import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { previewResponseSchema } from './response.schema.js'
import { PREVIEW_RESOURCE_TYPE, idOf, keyOf, previewsPath } from './resource.js'
import {
  askRegistrationService,
  assertIsCorrection,
  assertRegistrationServiceConfigured,
  correctionOf,
  correctorOf,
  refuseInvalidWrite
} from './write.js'
import { correctionDocumentSchema } from './write.schema.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { CorrectionDocument } from './write.js' */

/**
 * The route that asks the registration service what correcting one
 * registration's ORS IDs would change, with a dry run of the request applying
 * them would send. It changes nothing and keeps nothing, so it answers 200
 * with a preview that has no address.
 *
 * @param {{ regAccredApi: RegAccredApiConfig }} options - the registration service's settings
 */
export const orsIdCorrectionPreviewPost = ({ regAccredApi }) => ({
  method: 'POST',
  path: previewsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      {
        query: noQuerySchema,
        payload: correctionDocumentSchema,
        options: { abortEarly: false }
      },
      refuseInvalidWrite(PREVIEW_RESOURCE_TYPE)
    ),
    response: { status: { 200: previewResponseSchema } }
  },
  /**
   * @param {HapiRequest<CorrectionDocument>} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { payload, auth, logger } = request
    const { data } = payload
    assertIsCorrection(data, PREVIEW_RESOURCE_TYPE)
    const key = keyOf(data.attributes)
    const correctedBy = correctorOf(auth.credentials)
    assertRegistrationServiceConfigured(regAccredApi)

    const { request: preview } = correctionOf(data.attributes.changes)
    const result = await askRegistrationService(
      regAccredApi,
      {
        registrationNumber: key.registrationNumber,
        request: preview,
        correctedBy
      },
      { dryRun: true, logger }
    )

    return jsonApiResponse(
      h,
      {
        data: {
          type: PREVIEW_RESOURCE_TYPE,
          id: idOf(key),
          attributes: { ...key, result }
        }
      },
      StatusCodes.OK
    )
  }
})
