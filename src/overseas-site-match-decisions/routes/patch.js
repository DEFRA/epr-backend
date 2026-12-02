import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiFailure,
  jsonApiResponse
} from './json-api.js'
import { decisionResponseSchema } from './response.schema.js'
import {
  addressOf,
  decisionKeySchema,
  decisionPath,
  idOf,
  keyOf,
  noDecision,
  noQuerySchema,
  toResource
} from './resource.js'
import {
  assertIsDecision,
  assertSetsNone,
  decisionMakerOf,
  refuseInvalidWrite
} from './write.js'
import {
  DECISION_MAKER_ATTRIBUTES,
  KEY_ATTRIBUTES,
  changeDocumentSchema
} from './write.schema.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { CounterpartCopy, DecisionKey, OverseasSiteMatchDecisionsRepository, SiteAsSeen } from '../repository/port.js' */

/**
 * @typedef {{
 *   data: {
 *     type: string
 *     id: string
 *     attributes: { site?: SiteAsSeen, counterpart?: CounterpartCopy[], reason?: string }
 *   }
 * }} ChangeDocument
 */

/**
 * Refuses a resource other than the one the path names.
 *
 * @param {ChangeDocument['data']} data
 * @param {string} expectedId
 */
const assertIdIs = ({ id }, expectedId) => {
  if (id !== expectedId) {
    throw jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: 'id-mismatch',
        title: "The resource's id must be the one its address gives",
        source: { pointer: '/data/id' }
      }
    ])
  }
}

export const overseasSiteMatchDecisionPatch = {
  method: 'PATCH',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    validate: {
      params: decisionKeySchema,
      query: noQuerySchema,
      payload: changeDocumentSchema,
      options: { abortEarly: false },
      failAction: refuseInvalidWrite
    },
    response: { status: { 200: decisionResponseSchema } }
  },
  /**
   * @param {HapiRequest<ChangeDocument> & {
   *   overseasSiteMatchDecisionsRepository: OverseasSiteMatchDecisionsRepository
   *   params: Record<keyof DecisionKey, string>
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { overseasSiteMatchDecisionsRepository, params, payload, auth } =
      request
    const { data } = payload
    const key = keyOf(params)
    assertIsDecision(data)
    assertIdIs(data, idOf(key))
    assertSetsNone(data.attributes, [
      ...KEY_ATTRIBUTES,
      ...DECISION_MAKER_ATTRIBUTES
    ])

    const decision = await overseasSiteMatchDecisionsRepository.change(key, {
      ...data.attributes,
      decidedBy: decisionMakerOf(auth.credentials),
      decidedAt: new Date()
    })
    if (!decision) {
      throw noDecision()
    }

    return jsonApiResponse(
      h,
      { data: toResource(decision), links: { self: addressOf(key) } },
      StatusCodes.OK
    )
  }
}
