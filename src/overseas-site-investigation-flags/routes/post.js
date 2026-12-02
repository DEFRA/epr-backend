import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiFailure,
  jsonApiResponse
} from '#common/json-api/json-api.js'
import { assertSetsNone, noQuerySchema } from '#common/json-api/refusals.js'
import { toOverseasSiteKey } from '#common/validation/overseas-site-key.js'
import { flagResponseSchema } from './response.schema.js'
import { addressOf, flagsPath, toResource } from './resource.js'
import { assertIsFlag, flaggerOf, refuseInvalidWrite } from './write.js'
import { FLAGGER_ATTRIBUTES, createDocumentSchema } from './write.schema.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { FlagKey, OverseasSiteInvestigationFlagsRepository } from '../repository/port.js' */

/**
 * @typedef {{
 *   data: {
 *     type: string
 *     id?: unknown
 *     attributes: Record<keyof FlagKey, string> & { note: string }
 *   }
 * }} CreateDocument
 */

/**
 * Refuses an id the client chose. The server gives a flag its id.
 *
 * @param {CreateDocument['data']} data
 */
const assertHasNoId = (data) => {
  if (Object.hasOwn(data, 'id')) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      {
        code: 'client-generated-id',
        title: 'The server gives a flag its id',
        source: { pointer: '/data/id' }
      }
    ])
  }
}

export const overseasSiteInvestigationFlagPost = {
  method: 'POST',
  path: flagsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    validate: {
      query: noQuerySchema,
      payload: createDocumentSchema,
      options: { abortEarly: false },
      failAction: refuseInvalidWrite
    },
    response: { status: { 201: flagResponseSchema } }
  },
  /**
   * @param {HapiRequest<CreateDocument> & {
   *   overseasSiteInvestigationFlagsRepository: OverseasSiteInvestigationFlagsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { overseasSiteInvestigationFlagsRepository, payload, auth } = request
    const { data } = payload
    assertIsFlag(data)
    assertHasNoId(data)
    assertSetsNone(data.attributes, FLAGGER_ATTRIBUTES)

    const key = toOverseasSiteKey(data.attributes)
    const flag = {
      ...key,
      note: data.attributes.note,
      flaggedBy: flaggerOf(auth.credentials),
      flaggedAt: new Date()
    }
    const { outcome } =
      await overseasSiteInvestigationFlagsRepository.create(flag)
    if (outcome === 'flag-exists') {
      throw jsonApiFailure(StatusCodes.CONFLICT, [
        {
          code: 'flag-exists',
          title: 'The overseas site already has an investigation flag'
        }
      ])
    }

    return jsonApiResponse(
      h,
      { data: toResource(flag), links: { self: addressOf(key) } },
      StatusCodes.CREATED
    ).location(addressOf(key))
  }
}
