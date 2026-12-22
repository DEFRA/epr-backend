import Boom from '@hapi/boom'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { respondWithJsonApiFailures } from '#common/helpers/json-api.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import {
  PRN_STATUS,
  PRN_ACTOR,
  StatusConflictError,
  AccreditationStatusError,
  UnauthorisedTransitionError
} from '#packaging-recycling-notes/domain/model.js'
import { issuingWindowClosedFailureFor } from '#packaging-recycling-notes/domain/issuing-window.js'
import { updatePrnStatus } from '#packaging-recycling-notes/application/update-status.js'
import { auditPrnStatusTransition } from '#packaging-recycling-notes/application/audit.js'
import { writeConflictRefusal } from './write-conflict-refusal.js'

/**
 * @import { PackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/port.js'
 * @import { PackagingRecyclingNote, PrnStatus } from '#packaging-recycling-notes/domain/model.js'
 * @import { HapiRequest, TypedLogger } from '#common/hapi-types.js'
 * @import { OnPrnCancelled } from '#reports/index.js'
 * @import { PrnKeys } from './at-prn-keys.js'
 */

const UPDATE_STATUS_FAILURE = 'Failure updating a PRN status'

const statusValues = Object.values(PRN_STATUS)

/**
 * Infers the actor the requester is acting as, based on the PRN's current
 * status. Until the auth system carries actor identity, this is our best
 * proxy. Statuses not in this map have no valid internal actor, so
 * transitions from those statuses will be rejected by the domain validation.
 */
const INTERNAL_ACTOR_BY_STATUS = Object.freeze({
  [PRN_STATUS.DRAFT]: PRN_ACTOR.REPROCESSOR_EXPORTER,
  [PRN_STATUS.AWAITING_AUTHORISATION]: PRN_ACTOR.SIGNATORY,
  [PRN_STATUS.AWAITING_CANCELLATION]: PRN_ACTOR.SIGNATORY
})

const updateStatusPayloadSchema = Joi.object({
  status: Joi.string()
    .valid(...statusValues)
    .label('UpdatePrnStatusValue')
    .required()
    .messages({
      'any.only': `Status must be one of: ${statusValues.join(', ')}`,
      'any.required': 'Status is required'
    })
}).label('UpdatePrnStatusPayload')

/**
 * Builds the acting user from request credentials, defaulting id/name when
 * absent and only carrying email when it's actually a string.
 * @param {HapiRequest['auth']} auth
 */
const buildUser = (auth) => {
  const credentialEmail = auth.credentials?.email
  return {
    id: auth.credentials?.id ?? 'unknown',
    name: auth.credentials?.name ?? 'unknown',
    ...(typeof credentialEmail === 'string' ? { email: credentialEmail } : {})
  }
}

/**
 * Maps a status-update failure to the HTTP error it should surface as.
 * @param {*} error
 * @param {string} id
 * @param {TypedLogger} logger
 */
const mapUpdateStatusError = (error, id, logger) => {
  const conflict = writeConflictRefusal(error)
  if (conflict) {
    return conflict
  }

  if (error instanceof AccreditationStatusError) {
    return Boom.forbidden(error.message)
  }

  const issuingWindowClosed = issuingWindowClosedFailureFor(
    error,
    `prnId=${id}`
  )
  if (issuingWindowClosed) {
    return issuingWindowClosed
  }

  if (
    error instanceof StatusConflictError ||
    error instanceof UnauthorisedTransitionError
  ) {
    return Boom.badRequest(error.message)
  }

  if (error.isBoom) {
    return error
  }

  logger.error({
    err: error,
    message: UPDATE_STATUS_FAILURE,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
    }
  })

  return Boom.badImplementation(UPDATE_STATUS_FAILURE)
}

/**
 * Moves a PRN to a new status and responds with the body that `respond`
 * builds from the updated PRN.
 *
 * @param {(prn: PackagingRecyclingNote) => object} respond
 */
export const updatePrnStatusHandler =
  (respond) =>
  /**
   * @param {HapiRequest<{ status: PrnStatus }> & {
   *   packagingRecyclingNotesRepository: PackagingRecyclingNotesRepository,
   *   params: PrnKeys & { id: string },
   *   prnEvents: { onCancelled: OnPrnCancelled }
   * }} request
   * @param {Object} h - Hapi response toolkit
   */
  async (request, h) => {
    const {
      packagingRecyclingNotesRepository,
      ledgerRepository,
      organisationReadRepository,
      prnEvents,
      params,
      payload,
      logger,
      auth
    } = request
    const { organisationNumber, registrationNumber, accreditationNumber, id } =
      params
    const { status: newStatus } = payload
    const user = buildUser(auth)

    try {
      // Fetch PRN before update to capture previous state for audit
      const previousPrn = await packagingRecyclingNotesRepository.findById(id)

      if (!previousPrn) {
        throw Boom.notFound(`PRN not found: ${id}`)
      }

      // Infer the actor role from PRN status. Undefined for statuses
      // without a valid internal actor — domain validation rejects these.
      const actor = INTERNAL_ACTOR_BY_STATUS[previousPrn.status.currentStatus]

      const updatedPrn = await updatePrnStatus({
        prnRepository: packagingRecyclingNotesRepository,
        ledgerRepository,
        organisationReadRepository,
        prnEvents,
        logger,
        id,
        accreditationNumbers: {
          organisationNumber,
          registrationNumber,
          accreditationNumber
        },
        newStatus,
        actor,
        user,
        providedPrn: previousPrn
      })

      await auditPrnStatusTransition(request, id, previousPrn, updatedPrn)

      logger.info({
        message: `PRN status updated: id=${id}, -> ${newStatus}`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
          reference: id
        }
      })

      return h.response(respond(updatedPrn)).code(StatusCodes.OK)
    } catch (error) {
      throw mapUpdateStatusError(error, id, logger)
    }
  }

export const packagingRecyclingNotesUpdateStatus = {
  method: 'POST',
  options: {
    auth: getAuthConfig([SCOPES.organisationWrite]),
    ext: { onPreResponse: { method: respondWithJsonApiFailures } },
    tags: ['api'],
    validate: {
      payload: updateStatusPayloadSchema
    }
  }
}
