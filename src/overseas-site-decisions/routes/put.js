import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiFailure,
  jsonApiResponse
} from './json-api.js'
import { decisionDocumentSchema, refuseInvalidDocument } from './put.schema.js'
import {
  RESOURCE_TYPE,
  addressOf,
  decisionKeySchema,
  decisionPath,
  refuseInvalidKey,
  toResource
} from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit, HumanCredentials, MachineCredentials } from '#common/hapi-types.js' */
/** @import { CounterpartCopy, DecisionMaker, OverseasSiteDecisionsRepository, SiteAsSeen } from '../repository/port.js' */

/**
 * @typedef {{
 *   data: {
 *     type: string
 *     id: string
 *     attributes: { site: SiteAsSeen, counterpart: CounterpartCopy[], reason?: string }
 *   }
 * }} DecisionDocument
 */

/**
 * The person making the decision. Only a person decides, so a machine is
 * refused.
 *
 * @param {MachineCredentials | HumanCredentials} credentials
 * @returns {DecisionMaker}
 */
const decisionMakerOf = (credentials) => {
  if ('isMachine' in credentials) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      { code: 'not-a-person', title: 'Only a person can record a decision' }
    ])
  }
  const { id, email, name } = credentials
  return { id, email, ...(name === undefined ? {} : { name }) }
}

/**
 * Refuses a document whose resource is not the one the path names.
 *
 * @param {DecisionDocument['data']} data
 * @param {string} expectedId
 */
const assertNamesResourceAt = ({ type, id }, expectedId) => {
  if (type !== RESOURCE_TYPE) {
    throw jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: 'type-mismatch',
        title: `The resource's type must be ${RESOURCE_TYPE}`,
        source: { pointer: '/data/type' }
      }
    ])
  }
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

export const overseasSiteDecisionPut = {
  method: 'PUT',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    validate: {
      params: decisionKeySchema,
      payload: decisionDocumentSchema,
      options: { abortEarly: false },
      failAction: refuseInvalidValidation
    }
  },
  /**
   * @param {HapiRequest<DecisionDocument> & {
   *   overseasSiteDecisionsRepository: OverseasSiteDecisionsRepository
   *   params: { registrationNumber: string, orsId: string }
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { overseasSiteDecisionsRepository, params, payload, auth } = request
    const key = {
      registrationNumber: toRegistrationNumber(params.registrationNumber),
      orsId: params.orsId
    }
    assertNamesResourceAt(
      payload.data,
      `${key.registrationNumber}/${key.orsId}`
    )

    const decision = {
      ...key,
      ...payload.data.attributes,
      decidedBy: decisionMakerOf(auth.credentials),
      decidedAt: new Date()
    }
    const { replaced } = await overseasSiteDecisionsRepository.record(decision)

    const response = jsonApiResponse(
      h,
      { data: toResource(decision) },
      replaced ? StatusCodes.OK : StatusCodes.CREATED
    )
    return replaced ? response : response.location(addressOf(key))
  }
}

/**
 * Refuses a path that names no 2026 overseas site, then a document that is
 * not a decision.
 *
 * @param {HapiRequest} request
 * @param {HapiResponseToolkit} h
 * @param {Error & { output?: { payload?: { validation?: { source?: string } } } }} [error]
 */
function refuseInvalidValidation(request, h, error) {
  return error?.output?.payload?.validation?.source === 'params'
    ? refuseInvalidKey(request, h, error)
    : refuseInvalidDocument(request, h, error)
}
