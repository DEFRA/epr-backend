import Boom from '@hapi/boom'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { respondWithJsonApiFailures } from '#common/helpers/json-api.js'
import {
  PRN_STATUS,
  PRN_ACTOR,
  StatusConflictError,
  UnauthorisedTransitionError
} from '#packaging-recycling-notes/domain/model.js'
import {
  ADMIN_CANCELLABLE_PREVIOUS_STATUSES,
  issuingWindowClosedFailureFor
} from '#packaging-recycling-notes/domain/issuing-window.js'
import { prnLedgerId } from '#packaging-recycling-notes/domain/ledger-id.js'
import { validatedResponse } from '#common/helpers/response-validation.js'
import { adminPrnCancelResponseSchema } from '#packaging-recycling-notes/routes/response.schema.js'
import { updatePrnStatus } from '#packaging-recycling-notes/application/update-status.js'
import { auditPrnStatusTransition } from '#packaging-recycling-notes/application/audit.js'
import { writeConflictRefusal } from './write-conflict-refusal.js'

/**
 * @import { PackagingRecyclingNote } from '#packaging-recycling-notes/domain/model.js'
 * @import { PackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/port.js'
 * @import { HapiRequest, TypedLogger } from '#common/hapi-types.js'
 * @import { OnPrnCancelled } from '#reports/index.js'
 */

export const adminPackagingRecyclingNotesCancelPath =
  '/v1/admin/packaging-recycling-notes/{id}/cancel'

/**
 * Builds the acting user from admin request credentials. `HumanCredentials`
 * guarantees `id` and `email`, but `name` is optional — Entra admin tokens
 * carry no display name, so it falls back to the email to avoid stamping
 * `'unknown'` on the PRN's `status.cancelled.by` and the ledger event's
 * `createdBy` — the PRN actor summary (unlike the reports one) carries no
 * `position` field, so it is not set here; the admin's role is still
 * captured on the system log via `extractUserDetails`.
 *
 * @param {{ id: string, email: string, name?: string }} credentials
 */
const buildAdminUser = ({ id, email, name }) => ({
  id,
  name: name ?? email,
  email
})

/**
 * Fetches the PRN and confirms it is in a cancellable state, logging and
 * throwing the appropriate Boom error otherwise (404 if missing, 409 if not
 * `accepted` or `awaiting_acceptance`).
 *
 * @param {PackagingRecyclingNotesRepository} repository
 * @param {string} id
 * @param {TypedLogger} logger
 * @returns {Promise<*>} the cancellable PRN
 */
const findCancellablePrnOrThrow = async (repository, id, logger) => {
  const previousPrn = await repository.findById(id)

  if (!previousPrn) {
    logger.info({
      message: `Admin cancel refused: PRN not found: ${id}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.REQUEST_FAILURE,
        reference: id
      }
    })
    throw Boom.notFound(`PRN not found: ${id}`)
  }

  if (
    !ADMIN_CANCELLABLE_PREVIOUS_STATUSES.has(previousPrn.status.currentStatus)
  ) {
    logger.info({
      message: `Admin cancel refused: PRN ${id} is ${previousPrn.status.currentStatus}, not cancellable`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.REQUEST_FAILURE,
        reference: id
      }
    })
    throw Boom.conflict(
      `Cannot cancel a PRN with status '${previousPrn.status.currentStatus}'; only an accepted or awaiting acceptance PRN can be cancelled`
    )
  }

  return previousPrn
}

/**
 * @param {PackagingRecyclingNote} prn
 */
const buildResponse = (prn) => ({
  id: prn.id,
  prnNumber: prn.prnNumber,
  status: prn.status.currentStatus,
  tonnage: prn.tonnage,
  obligationYear: prn.obligationYear,
  updatedAt: prn.updatedAt
})

/**
 * Transitions the given PRN to cancelled, audits the change, logs success and
 * responds 200 with the body that `respond` builds from the cancelled PRN.
 *
 * @param {HapiRequest & {
 *   packagingRecyclingNotesRepository: PackagingRecyclingNotesRepository,
 *   prnEvents: { onCancelled: OnPrnCancelled }
 * }} request
 * @param {*} previousPrn
 * @param {string} id
 * @param {Object} h - Hapi response toolkit
 * @param {(prn: PackagingRecyclingNote) => object} respond
 */
const performCancellation = async (request, previousPrn, id, h, respond) => {
  const {
    packagingRecyclingNotesRepository,
    ledgerRepository,
    organisationReadRepository,
    prnEvents,
    logger,
    auth
  } = request

  const user = buildAdminUser(
    /** @type {{ id: string, email: string, name?: string }} */ (
      auth.credentials
    )
  )

  const updatedPrn = await updatePrnStatus({
    prnRepository: packagingRecyclingNotesRepository,
    ledgerRepository,
    organisationReadRepository,
    prnEvents,
    logger,
    id,
    accreditationNumbers: prnLedgerId(previousPrn),
    newStatus: PRN_STATUS.CANCELLED,
    actor: PRN_ACTOR.SERVICE_MAINTAINER,
    user,
    providedPrn: previousPrn
  })

  await auditPrnStatusTransition(request, id, previousPrn, updatedPrn)

  logger.info({
    message: `Admin cancel succeeded: PRN ${id} is now cancelled`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
      reference: id
    }
  })

  return h.response(respond(updatedPrn)).code(StatusCodes.OK)
}

/**
 * Maps a cancellation failure to the HTTP error it should surface as.
 *
 * This handler checks the fetched document is `accepted` or
 * `awaiting_acceptance`, but the transition is ruled on again at the ledger
 * head against the PRN projected from the stream. The two disagree whenever
 * another writer has changed the PRN's status since, so a status conflict is
 * the ordinary refusal for a losing request rather than a broken invariant.
 *
 * @param {*} error
 * @param {string} path
 * @param {string} id
 * @param {TypedLogger} logger
 */
const mapAdminCancelError = (error, path, id, logger) => {
  const conflict = writeConflictRefusal(error)
  if (conflict) {
    return conflict
  }

  if (
    error instanceof StatusConflictError ||
    error instanceof UnauthorisedTransitionError
  ) {
    return Boom.conflict(error.message)
  }

  const issuingWindowClosed = issuingWindowClosedFailureFor(
    error,
    `prnId=${id}`
  )
  if (issuingWindowClosed) {
    return issuingWindowClosed
  }

  if (error.isBoom) {
    return error
  }

  logger.error({
    err: error,
    message: `Admin cancel failed unexpectedly: id=${id}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE,
      reference: id
    }
  })

  return Boom.badImplementation(`Failure on ${path}`)
}

/**
 * Cancels a PRN as an admin and responds with the body that `respond` builds
 * from the cancelled PRN.
 *
 * @param {(prn: PackagingRecyclingNote) => object} respond
 */
export const cancelPrnHandler =
  (respond) =>
  /**
   * @param {HapiRequest & {
   *   packagingRecyclingNotesRepository: PackagingRecyclingNotesRepository,
   *   params: { id: string },
   *   prnEvents: { onCancelled: OnPrnCancelled }
   * }} request
   * @param {Object} h - Hapi response toolkit
   */
  async (request, h) => {
    const { packagingRecyclingNotesRepository, params, logger } = request
    const { id } = params

    logger.info({
      message: `Admin cancel requested: id=${id}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
        reference: id
      }
    })

    try {
      const previousPrn = await findCancellablePrnOrThrow(
        packagingRecyclingNotesRepository,
        id,
        logger
      )

      return await performCancellation(request, previousPrn, id, h, respond)
    } catch (error) {
      throw mapAdminCancelError(
        error,
        adminPackagingRecyclingNotesCancelPath,
        id,
        logger
      )
    }
  }

export const adminPackagingRecyclingNotesCancel = {
  method: 'POST',
  path: adminPackagingRecyclingNotesCancelPath,
  options: {
    auth: getAuthConfig([SCOPES.adminWrite]),
    ext: { onPreResponse: { method: respondWithJsonApiFailures } },
    tags: ['api', 'admin'],
    response: validatedResponse(adminPrnCancelResponseSchema),
    validate: {
      params: Joi.object({
        id: Joi.string().hex().length(24).required()
      })
    }
  },
  handler: cancelPrnHandler(buildResponse)
}
