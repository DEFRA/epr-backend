import Boom from '@hapi/boom'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiFailure,
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { correctionResponseSchema } from './response.schema.js'
import {
  RESOURCE_TYPE,
  addressOf,
  correctionsPath,
  keyOf,
  toResource
} from './resource.js'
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
/** @import { HapiRequest, HapiResponseToolkit, TypedLogger } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { AnsweredCorrection, CorrectionKey, OrsIdChange, OrsIdCorrectionsRepository, PendingCorrection } from '../repository/port.js' */
/** @import { AskedChange, CorrectionDocument } from './write.js' */

/** @param {CorrectionKey} key */
const correctionExists = (key) =>
  jsonApiFailure(StatusCodes.CONFLICT, [
    {
      code: 'correction-exists',
      title: "The registration's ORS IDs have already been corrected",
      detail: `The correction is at ${addressOf(key)}`
    }
  ])

const otherChangesPending = () =>
  jsonApiFailure(StatusCodes.CONFLICT, [
    {
      code: 'correction-pending',
      title:
        "Other changes to the registration's ORS IDs have no known outcome",
      detail: 'Send those changes again to find out what became of them.'
    }
  ])

/**
 * @param {OrsIdChange} a
 * @param {AskedChange} b
 */
const isSameChange = (a, b) =>
  a.copy.year === b.copy.year &&
  a.copy.applicationReference === b.copy.applicationReference &&
  a.copy.siteId === b.copy.siteId &&
  a.currentOrsId === b.currentOrsId &&
  a.newOrsId === b.newOrsId

/**
 * Whether the changes are the pending correction's. A registration's changes
 * name each copy once.
 *
 * @param {PendingCorrection} pending
 * @param {AskedChange[]} changes
 */
const areItsChanges = (pending, changes) =>
  pending.changes.length === changes.length &&
  pending.changes.every((recorded) =>
    changes.some((change) => isSameChange(recorded, change))
  )

/**
 * Sends a pending correction's request in the name of whoever asked for it.
 *
 * @param {RegAccredApiConfig} regAccredApi
 * @param {PendingCorrection} pending
 * @param {TypedLogger} logger
 * @returns {Promise<AnsweredCorrection>}
 */
const send = async (regAccredApi, pending, logger) => ({
  ...pending,
  status: 'corrected',
  result: await askRegistrationService(
    regAccredApi,
    {
      registrationNumber: pending.registrationNumber,
      request: pending.request,
      correctedBy: pending.correctedBy
    },
    { dryRun: false, logger }
  )
})

/**
 * The route that has the registration service correct one registration's ORS
 * IDs, and records that it has. It records the request as pending before it
 * sends it. A refusal of a new request
 * removes the record, so the changes can be sent again. Any other failure
 * leaves it pending. The same changes sent again resend the pending request,
 * which finds out what became of it, and a refusal then leaves it pending.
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
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      {
        query: noQuerySchema,
        payload: correctionDocumentSchema,
        options: { abortEarly: false }
      },
      refuseInvalidWrite(RESOURCE_TYPE)
    ),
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
    assertRegistrationServiceConfigured(regAccredApi)

    const existing = await orsIdCorrectionsRepository.find(key)
    if (existing?.status === 'corrected') {
      throw correctionExists(key)
    }

    /** @type {AnsweredCorrection} */
    let correction
    if (existing) {
      if (!areItsChanges(existing, data.attributes.changes)) {
        throw otherChangesPending()
      }
      correction = await send(regAccredApi, existing, logger)
    } else {
      /** @type {PendingCorrection} */
      const pending = {
        status: 'pending',
        ...key,
        ...correctionOf(data.attributes.changes),
        correctedBy,
        correctedAt: new Date()
      }
      const { outcome } = await orsIdCorrectionsRepository.create(pending)
      if (outcome === 'correction-exists') {
        throw correctionExists(key)
      }
      try {
        correction = await send(regAccredApi, pending, logger)
      } catch (error) {
        if (Boom.isBoom(error, StatusCodes.UNPROCESSABLE_ENTITY)) {
          await orsIdCorrectionsRepository.remove(key)
        }
        throw error
      }
    }
    await orsIdCorrectionsRepository.complete(correction)

    return jsonApiResponse(
      h,
      { data: toResource(correction), links: { self: addressOf(key) } },
      StatusCodes.CREATED
    ).location(addressOf(key))
  }
})
