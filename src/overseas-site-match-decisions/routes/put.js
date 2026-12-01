import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiFailure,
  jsonApiResponse
} from './json-api.js'
import { decisionDocumentSchema, refuseInvalidDocument } from './put.schema.js'
import { decisionResponseSchema } from './response.schema.js'
import {
  RESOURCE_TYPE,
  addressOf,
  decisionKeySchema,
  decisionPath,
  idOf,
  failedPartOf,
  noQuerySchema,
  refuseInvalidRequest,
  toResource
} from './resource.js'

/** @import { HapiRequest, HapiResponseToolkit, HumanCredentials, MachineCredentials } from '#common/hapi-types.js' */
/** @import { CounterpartCopy, DecisionKey, DecisionMaker, OverseasSiteMatchDecisionsRepository, SiteAsSeen } from '../repository/port.js' */
/** @import { ValidationFailure } from './resource.js' */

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

export const overseasSiteMatchDecisionPut = {
  method: 'PUT',
  path: decisionPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    validate: {
      params: decisionKeySchema,
      query: noQuerySchema,
      payload: decisionDocumentSchema,
      options: { abortEarly: false },
      failAction: refuseInvalidValidation
    },
    response: {
      status: { 200: decisionResponseSchema, 201: decisionResponseSchema }
    }
  },
  /**
   * @param {HapiRequest<DecisionDocument> & {
   *   overseasSiteMatchDecisionsRepository: OverseasSiteMatchDecisionsRepository
   *   params: Record<keyof DecisionKey, string>
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { overseasSiteMatchDecisionsRepository, params, payload, auth } =
      request
    const key = {
      organisationNumber: toOrganisationNumber(params.organisationNumber),
      registrationNumber: toRegistrationNumber(params.registrationNumber),
      orsId: params.orsId
    }
    assertNamesResourceAt(payload.data, idOf(key))

    const decision = {
      ...key,
      ...payload.data.attributes,
      decidedBy: decisionMakerOf(auth.credentials),
      decidedAt: new Date()
    }
    const { replaced } =
      await overseasSiteMatchDecisionsRepository.record(decision)

    const response = jsonApiResponse(
      h,
      { data: toResource(decision), links: { self: addressOf(key) } },
      replaced ? StatusCodes.OK : StatusCodes.CREATED
    )
    return replaced ? response : response.location(addressOf(key))
  }
}

/**
 * Refuses a document that is not a decision, or else a request
 * `refuseInvalidRequest` refuses.
 *
 * @param {HapiRequest} request
 * @param {HapiResponseToolkit} h
 * @param {ValidationFailure} [error]
 */
function refuseInvalidValidation(request, h, error) {
  return failedPartOf(error) === 'payload'
    ? refuseInvalidDocument(request, h, error)
    : refuseInvalidRequest(request, h, error)
}
