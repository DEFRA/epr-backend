import Boom from '@hapi/boom'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiFailure,
  jsonApiResponse,
  noQuerySchema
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
  correctorOf,
  readCopies,
  refuseInvalidWrite
} from './write.js'
import { correctionDocumentSchema } from './write.schema.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { AnsweredCorrection, CorrectionKey, OrsIdChange, OrsIdCorrectionsRepository, PendingCorrection, RecordedChange } from '../repository/port.js' */
/** @import { RegistrationServiceOutcome } from '../registration-service-ors-ids.js' */
/** @import { CopyRead, CorrectionDocument } from './write.js' */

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
 * Each change with the ORS ID its copy has now, or a 422 naming each change
 * whose copy the registration service does not hold.
 *
 * @param {OrsIdChange[]} changes
 * @param {CopyRead[]} reads - what was read for each change, in order
 * @returns {RecordedChange[]}
 */
const recordedChangesOf = (changes, reads) => {
  /** @type {RecordedChange[]} */
  const recorded = []
  /** @type {number[]} */
  const unheld = []
  reads.forEach((read, index) => {
    if (read.found) {
      recorded.push({ ...changes[index], previousOrsId: read.orsId })
    } else {
      unheld.push(index)
    }
  })
  if (unheld.length > 0) {
    throw jsonApiFailure(
      StatusCodes.UNPROCESSABLE_ENTITY,
      unheld.map((index) => ({
        code: 'copy-not-held',
        title: 'The registration service holds no such copy of the site',
        source: { pointer: `/data/attributes/changes/${index}` }
      }))
    )
  }
  return recorded
}

/**
 * The route that has the registration service correct one registration's ORS
 * IDs, and records that it has. It records the changes as pending before it
 * calls, with the ORS ID each copy has then, so a second request is refused
 * rather than sent. A refusal removes the record, so the changes can be sent
 * again. Any other failure leaves it pending, for a person to complete once
 * they know the outcome.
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
    assertRegistrationServiceConfigured(regAccredApi)
    if (await orsIdCorrectionsRepository.find(key)) {
      throw correctionExists(key)
    }

    const { changes } = data.attributes
    /** @type {PendingCorrection} */
    const pending = {
      status: 'pending',
      ...key,
      changes: recordedChangesOf(
        changes,
        await readCopies(regAccredApi, key, changes, logger)
      ),
      correctedBy,
      correctedAt: new Date()
    }
    const { outcome } = await orsIdCorrectionsRepository.create(pending)
    if (outcome === 'correction-exists') {
      throw correctionExists(key)
    }

    /** @type {RegistrationServiceOutcome} */
    let answer
    try {
      answer = await askRegistrationService(
        regAccredApi,
        { registrationNumber: key.registrationNumber, changes, correctedBy },
        { dryRun: false, logger }
      )
    } catch (error) {
      if (Boom.isBoom(error, StatusCodes.UNPROCESSABLE_ENTITY)) {
        await orsIdCorrectionsRepository.remove(key)
      }
      throw error
    }
    /** @type {AnsweredCorrection} */
    const correction = { ...pending, status: 'corrected', sites: answer.sites }
    await orsIdCorrectionsRepository.complete(correction)

    return jsonApiResponse(
      h,
      { data: toResource(correction), links: { self: addressOf(key) } },
      StatusCodes.CREATED
    ).location(addressOf(key))
  }
})
