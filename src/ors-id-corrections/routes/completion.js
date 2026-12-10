import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { REG_ACCRED_REQUEST_TIMEOUT_MS } from '#common/helpers/reg-accred-api.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiFailure,
  jsonApiResponse
} from '#common/helpers/json-api.js'
import { completionResponseSchema } from './response.schema.js'
import {
  COMPLETION_RESOURCE_TYPE,
  completionsPath,
  correctionKeySchema,
  idOf,
  keyOf,
  noCorrection,
  noQuerySchema
} from './resource.js'
import {
  assertRegistrationServiceConfigured,
  correctorOf,
  readCopies,
  refuseInvalidWrite
} from './write.js'
import { optionalDocumentMembers } from './write.schema.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { CorrectionKey, OrsIdCorrectionsRepository, OrsIdFound, PendingCorrection, RecordedChange } from '../repository/port.js' */
/** @import { CopyRead } from './write.js' */

/**
 * The document that asks for a completion. A completion has no attributes:
 * what it finds comes from the registration service.
 *
 * @typedef {{ data: { type: string } }} CompletionDocument
 */

const completionDocumentSchema = Joi.object({
  ...optionalDocumentMembers,
  data: Joi.object({
    type: Joi.string().required(),
    meta: Joi.object()
  }).required()
})

/**
 * Whether the copy holds the change: the ORS ID asked for, or for a `null`
 * change any ORS ID other than the one it had before.
 *
 * @param {RecordedChange} change
 * @param {CopyRead} read
 * @returns {read is { found: true, orsId: string }}
 */
const holdsChange = (change, read) =>
  read.found &&
  read.orsId !== null &&
  (change.newOrsId === null
    ? read.orsId !== change.previousOrsId
    : read.orsId === change.newOrsId)

/**
 * Whether the copy still has the ORS ID it had before the change was sent.
 *
 * @param {RecordedChange} change
 * @param {CopyRead} read
 */
const lacksChange = (change, read) =>
  read.found && read.orsId === change.previousOrsId

/**
 * The ORS ID each copy has, where every change is in place, or else null.
 *
 * @param {RecordedChange[]} changes
 * @param {CopyRead[]} reads - what was read for each change, in order
 * @returns {OrsIdFound[] | null}
 */
const orsIdsFoundOf = (changes, reads) => {
  /** @type {OrsIdFound[]} */
  const found = []
  for (const [index, change] of changes.entries()) {
    const read = reads[index]
    if (!holdsChange(change, read)) {
      return null
    }
    found.push({ copy: change.copy, orsId: read.orsId })
  }
  return found
}

const RECORDING_MARGIN_MS = 60_000

/**
 * How long after a correction is sent its call to the registration service
 * may still be under way: the call's timeout, and a margin for recording its
 * answer. A completion within it could remove a correction the call is about
 * to answer.
 */
const SEND_WINDOW_MS = REG_ACCRED_REQUEST_TIMEOUT_MS + RECORDING_MARGIN_MS

const sendInProgress = () =>
  jsonApiFailure(StatusCodes.CONFLICT, [
    {
      code: 'send-in-progress',
      title:
        'The changes may still be on their way to the registration service',
      detail: 'Try again in a minute.'
    }
  ])

/** @param {CorrectionKey} key */
const completeAlready = (key) =>
  jsonApiFailure(StatusCodes.CONFLICT, [
    {
      code: 'correction-complete',
      title: "The registration's correction already has its outcome",
      detail: `The registration ${key.registrationNumber} is not pending`
    }
  ])

const outcomeUnclear = () =>
  jsonApiFailure(StatusCodes.CONFLICT, [
    {
      code: 'outcome-unclear',
      title:
        'The registration service holds some of the changes but not all of them',
      detail:
        'The correction stays pending. Compare the registration service with the changes before completing it.'
    }
  ])

/**
 * The route that completes a pending correction from a read of the
 * registration service, changing nothing there. Where every change is in
 * place, the correction is confirmed. Where none is, the correction is
 * removed, so the changes can be sent again. Anything between is refused,
 * leaving the correction pending.
 *
 * @param {{ regAccredApi: RegAccredApiConfig }} options - the registration service's settings
 */
export const orsIdCorrectionCompletionPost = ({ regAccredApi }) => ({
  method: 'POST',
  path: completionsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    validate: {
      params: correctionKeySchema,
      query: noQuerySchema,
      payload: completionDocumentSchema,
      failAction: refuseInvalidWrite(COMPLETION_RESOURCE_TYPE)
    },
    response: { status: { 200: completionResponseSchema } }
  },
  /**
   * @param {HapiRequest<CompletionDocument> & {
   *   orsIdCorrectionsRepository: OrsIdCorrectionsRepository
   *   params: Record<keyof CorrectionKey, string>
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { orsIdCorrectionsRepository, params, payload, auth, logger } =
      request
    assertIsCompletion(payload.data)
    const key = keyOf(params)
    const confirmedBy = correctorOf(auth.credentials)
    assertRegistrationServiceConfigured(regAccredApi)
    const correction = await orsIdCorrectionsRepository.find(key)
    if (!correction) {
      throw noCorrection()
    }
    if (correction.status !== 'pending') {
      throw completeAlready(key)
    }
    if (Date.now() - correction.correctedAt.getTime() < SEND_WINDOW_MS) {
      throw sendInProgress()
    }

    const outcome = await completionOf(
      correction,
      await readCopies(regAccredApi, key, correction.changes, logger),
      { orsIdCorrectionsRepository, confirmedBy }
    )

    return jsonApiResponse(
      h,
      {
        data: {
          type: COMPLETION_RESOURCE_TYPE,
          id: idOf(key),
          attributes: { ...key, outcome }
        }
      },
      StatusCodes.OK
    )
  }
})

/** @param {CompletionDocument['data']} data */
const assertIsCompletion = (data) => {
  if (data.type !== COMPLETION_RESOURCE_TYPE) {
    throw jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: 'type-mismatch',
        title: `The resource's type must be ${COMPLETION_RESOURCE_TYPE}`,
        source: { pointer: '/data/type' }
      }
    ])
  }
}

/**
 * Records what the read found, and says what became of the correction.
 *
 * @param {PendingCorrection} correction
 * @param {CopyRead[]} reads
 * @param {{
 *   orsIdCorrectionsRepository: OrsIdCorrectionsRepository
 *   confirmedBy: PendingCorrection['correctedBy']
 * }} options
 * @returns {Promise<'confirmed' | 'removed'>}
 */
const completionOf = async (
  correction,
  reads,
  { orsIdCorrectionsRepository, confirmedBy }
) => {
  const orsIdsFound = orsIdsFoundOf(correction.changes, reads)
  if (orsIdsFound) {
    await orsIdCorrectionsRepository.complete({
      ...correction,
      status: 'confirmed',
      orsIdsFound,
      confirmedBy,
      confirmedAt: new Date()
    })
    return 'confirmed'
  }
  if (
    correction.changes.every((change, index) =>
      lacksChange(change, reads[index])
    )
  ) {
    await orsIdCorrectionsRepository.remove(correction)
    return 'removed'
  }
  throw outcomeUnclear()
}
