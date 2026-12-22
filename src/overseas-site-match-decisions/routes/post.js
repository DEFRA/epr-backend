import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { jsonApiFailure } from '#common/helpers/json-api-failure.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { decisionResponseSchema } from './response.schema.js'
import { addressOf, decisionsPath, keyOf, toResource } from './resource.js'
import {
  assertIsDecision,
  assertSetsNone,
  counterpartAlreadyChosen,
  decisionMakerOf,
  refuseInvalidWrite
} from './write.js'
import { SERVER_SET_ATTRIBUTES, createDocumentSchema } from './write.schema.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { CounterpartCopy, DecisionKey, OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

/**
 * @typedef {{
 *   data: {
 *     type: string
 *     id?: unknown
 *     attributes: Record<keyof DecisionKey, string> & {
 *       counterpart: CounterpartCopy[] | null
 *       reason: string
 *     }
 *   }
 * }} CreateDocument
 */

/**
 * Refuses an id the client chose. The server gives a decision its id.
 *
 * @param {CreateDocument['data']} data
 */
const assertHasNoId = (data) => {
  if (Object.hasOwn(data, 'id')) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      {
        code: 'client-generated-id',
        title: 'The server gives a decision its id',
        source: { pointer: '/data/id' }
      }
    ])
  }
}

export const overseasSiteMatchDecisionPost = {
  method: 'POST',
  path: decisionsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      {
        query: noQuerySchema,
        payload: createDocumentSchema,
        options: { abortEarly: false }
      },
      refuseInvalidWrite
    ),
    response: { status: { 201: decisionResponseSchema } }
  },
  /**
   * @param {HapiRequest<CreateDocument> & {
   *   overseasSiteMatchDecisionsRepository: OverseasSiteMatchDecisionsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { overseasSiteMatchDecisionsRepository, payload, auth } = request
    const { data } = payload
    assertIsDecision(data)
    assertHasNoId(data)
    assertSetsNone(data.attributes, SERVER_SET_ATTRIBUTES)

    const { counterpart, reason } = data.attributes
    const key = keyOf(data.attributes)
    const decision = {
      ...key,
      counterpart,
      reason,
      decidedBy: decisionMakerOf(auth.credentials),
      decidedAt: new Date()
    }
    const { outcome } =
      await overseasSiteMatchDecisionsRepository.create(decision)
    if (outcome === 'counterpart-already-chosen') {
      throw counterpartAlreadyChosen()
    }
    if (outcome === 'decision-exists') {
      throw jsonApiFailure(StatusCodes.CONFLICT, [
        {
          code: 'decision-exists',
          title: 'The overseas site already has a decision',
          detail: `Change it with a PATCH to ${addressOf(key)}`
        }
      ])
    }

    return jsonApiResponse(
      h,
      { data: toResource(decision), links: { self: addressOf(key) } },
      StatusCodes.CREATED
    ).location(addressOf(key))
  }
}
