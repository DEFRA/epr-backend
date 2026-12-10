import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiFailure,
  jsonApiResponse
} from '#common/helpers/json-api.js'
import { correctionResponseSchema } from './response.schema.js'
import {
  RESOURCE_TYPE,
  addressOf,
  correctionsPath,
  keyOf,
  noQuerySchema,
  toResource
} from './resource.js'
import {
  askRegistrationService,
  assertIsCorrection,
  correctorOf,
  refuseInvalidWrite
} from './write.js'
import { correctionDocumentSchema } from './write.schema.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { CorrectionKey, OrsIdCorrectionsRepository } from '../repository/port.js' */
/** @import { CorrectionDocument } from './write.js' */

/** @param {CorrectionKey} key */
const correctionExists = (key) =>
  jsonApiFailure(StatusCodes.CONFLICT, [
    {
      code: 'correction-exists',
      title: "The registration's ORS IDs have already been corrected",
      detail: `The correction is at ${addressOf(key)}`
    }
  ])

/**
 * The route that has the registration service correct one registration's ORS
 * IDs, and records that it has. A registration is corrected once, so the
 * registration service is not asked again once its correction is recorded.
 *
 * @param {{ regAccredApi: RegAccredApiConfig }} options - the registration service's settings
 */
export const orsIdCorrectionPost = ({ regAccredApi }) => ({
  method: 'POST',
  path: correctionsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    validate: {
      query: noQuerySchema,
      payload: correctionDocumentSchema,
      options: { abortEarly: false },
      failAction: refuseInvalidWrite(RESOURCE_TYPE)
    },
    response: { status: { 201: correctionResponseSchema } }
  },
  /**
   * @param {HapiRequest<CorrectionDocument> & {
   *   orsIdCorrectionsRepository: OrsIdCorrectionsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { orsIdCorrectionsRepository, payload, auth, logger } = request
    const { data } = payload
    assertIsCorrection(data, RESOURCE_TYPE)
    const key = keyOf(data.attributes)
    const correctedBy = correctorOf(auth.credentials)
    if (await orsIdCorrectionsRepository.find(key)) {
      throw correctionExists(key)
    }

    const { changes } = data.attributes
    const { sites } = await askRegistrationService(
      regAccredApi,
      { registrationNumber: key.registrationNumber, changes, correctedBy },
      { dryRun: false, logger }
    )
    const correction = {
      ...key,
      changes,
      sites,
      correctedBy,
      correctedAt: new Date()
    }
    const { outcome } = await orsIdCorrectionsRepository.create(correction)
    if (outcome === 'correction-exists') {
      throw correctionExists(key)
    }

    return jsonApiResponse(
      h,
      { data: toResource(correction), links: { self: addressOf(key) } },
      StatusCodes.CREATED
    ).location(addressOf(key))
  }
})
