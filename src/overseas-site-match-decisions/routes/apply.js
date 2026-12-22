import { randomUUID } from 'node:crypto'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import {
  askRegistrationService,
  assertIsCorrection,
  assertRegistrationServiceConfigured,
  movesOf,
  refuseInvalidWrite,
  registrationKeyOf,
  requestOf
} from './ors-id-changes.js'
import { correctionDocumentSchema } from './ors-id-changes.schema.js'
import {
  recordsOfRegistration,
  withNewOrsIdsPicked
} from './pick-new-ors-ids.js'
import { CORRECTION_TYPE, correctionsPath, toResource } from './resource.js'
import { appliedResponseSchema } from './response.schema.js'
import { decisionMakerOf } from './write.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { RegistrationServiceRefusal } from '../registration-service-ors-ids.js' */
/** @import { Application, ApplicationSent, OrsIdMove, OverseasSiteMatchDecisionsRepository, OverseasSiteRecord } from '../repository/port.js' */
/** @import { CorrectionHapiRequest, RegistrationKey } from './ors-id-changes.js' */

/**
 * The moves to send in a request, who it is sent for and when, and whether it
 * was sent before.
 *
 * @typedef {ApplicationSent & { isResend: boolean }} Sending
 */

/**
 * The 2026 ORS ID whose site records a move: the ORS ID the copy takes, or the
 * one it gives up for a new one.
 *
 * @param {OrsIdMove} move
 */
const siteOrsIdOf = ({ from, to }) => to ?? from

/** @param {OrsIdMove} move */
const moveText = ({ copy, from, to }) =>
  JSON.stringify([copy.year, copy.applicationReference, copy.siteId, from, to])

/** @param {OrsIdMove[]} moves */
const inTextOrder = (moves) =>
  moves.map(moveText).sort((x, y) => x.localeCompare(y))

/**
 * Whether two lists of moves move the same copies the same way.
 *
 * @param {OrsIdMove[]} a
 * @param {OrsIdMove[]} b
 */
const areSameMoves = (a, b) =>
  a.length === b.length && inTextOrder(a).join() === inTextOrder(b).join()

/**
 * The registration's pending request that sent exactly these moves, when it
 * has one, with the new ORS IDs it was sent with. A request that a later one
 * has replaced on any of its sites is left out. Its other sites' moves are not
 * all it sent, and the registration service refuses a request ID it has had
 * with other pairs.
 *
 * @param {OverseasSiteRecord[]} records - the registration's records
 * @param {OrsIdMove[]} asked
 * @returns {ApplicationSent | null}
 */
const pendingSendingOf = (records, asked) => {
  /** @type {Map<string, ApplicationSent>} */
  const pending = new Map()
  const replaced = new Set(
    records.flatMap(({ earlierApplications = [] }) =>
      earlierApplications.map(({ requestId }) => requestId)
    )
  )
  for (const { application } of records) {
    if (
      application?.status === 'pending' &&
      !replaced.has(application.requestId)
    ) {
      const { requestId, moves, appliedBy, appliedAt } = application
      pending.set(requestId, {
        requestId,
        moves: [...(pending.get(requestId)?.moves ?? []), ...moves],
        appliedBy,
        appliedAt
      })
    }
  }
  return (
    [...pending.values()].find(({ moves }) => areSameMoves(moves, asked)) ??
    null
  )
}

/**
 * Records, on each site the moves are recorded on, the application of its
 * moves.
 *
 * @param {OverseasSiteMatchDecisionsRepository} repository
 * @param {RegistrationKey} registration
 * @param {OrsIdMove[]} moves
 * @param {(siteMoves: OrsIdMove[]) => Application} applicationOf
 */
const recordOnEachSite = (repository, registration, moves, applicationOf) =>
  Promise.all(
    [...Map.groupBy(moves, siteOrsIdOf)]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([orsId, siteMoves]) =>
        repository.recordApplication(
          { ...registration, orsId },
          applicationOf(siteMoves)
        )
      )
  )

/**
 * Whether the registration service refused the request because a site has
 * taken one of the new ORS IDs picked for it. The request can then never be
 * applied, and was not when it was sent before.
 *
 * @param {RegistrationServiceRefusal} refusal
 * @param {OrsIdMove[]} moves
 */
const isPickedOrsIdTaken = ({ problems }, moves) =>
  problems.some(
    ({ code, orsIds = [] }) =>
      code === 'ors_id_taken' &&
      moves.some(
        ({ picked }) => picked !== undefined && orsIds.includes(picked)
      )
  )

/**
 * @param {RegAccredApiConfig} regAccredApi
 */
const applyCorrection =
  (regAccredApi) =>
  /**
   * @param {CorrectionHapiRequest} request
   * @param {HapiResponseToolkit} h
   */
  async (request, h) => {
    const {
      overseasSiteMatchDecisionsRepository,
      organisationReadRepository,
      payload,
      auth,
      logger
    } = request
    const { data } = payload
    assertIsCorrection(data, CORRECTION_TYPE)
    const registration = registrationKeyOf(data.attributes)
    const appliedBy = decisionMakerOf(auth.credentials)
    assertRegistrationServiceConfigured(regAccredApi)
    const asked = movesOf(data.attributes.changes)

    const records = await recordsOfRegistration(
      overseasSiteMatchDecisionsRepository,
      registration
    )
    const pending = pendingSendingOf(records, asked)
    /** @type {Sending} */
    const sending = pending
      ? { ...pending, isResend: true }
      : {
          requestId: randomUUID(),
          moves: await withNewOrsIdsPicked(
            asked,
            { registration, records, appliedBy },
            { organisations: organisationReadRepository, regAccredApi, logger }
          ),
          appliedBy,
          appliedAt: new Date(),
          isResend: false
        }
    /** @param {(sent: ApplicationSent) => Application} outcomeOf */
    const record = (outcomeOf) =>
      recordOnEachSite(
        overseasSiteMatchDecisionsRepository,
        registration,
        sending.moves,
        (siteMoves) =>
          outcomeOf({
            requestId: sending.requestId,
            moves: siteMoves,
            appliedBy: sending.appliedBy,
            appliedAt: sending.appliedAt
          })
      )

    await record((application) => ({ ...application, status: 'pending' }))
    const result = await askRegistrationService(
      regAccredApi,
      {
        registrationNumber: registration.registrationNumber,
        request: requestOf(sending.moves, sending.requestId),
        appliedBy: sending.appliedBy
      },
      {
        dryRun: false,
        logger,
        onRefusal: async (refusal) => {
          if (!sending.isResend || isPickedOrsIdTaken(refusal, sending.moves)) {
            await record((application) => ({
              ...application,
              status: 'refused',
              problems: refusal.problems
            }))
          }
        }
      }
    )
    const applied = await record((application) => {
      const from = new Set(application.moves.map((move) => move.from))
      return {
        ...application,
        status: 'applied',
        pairs: result.pairs.filter((pair) => from.has(pair.from))
      }
    })

    return jsonApiResponse(
      h,
      {
        data: applied.map(toResource),
        meta: {
          requestId: sending.requestId,
          released: result.released,
          warnings: result.warnings,
          applications: result.applications
        }
      },
      StatusCodes.OK
    )
  }

/**
 * The route that has the registration service correct one registration's ORS
 * IDs, and records on each site the changes move what became of them. Each
 * site's record is pending before the request goes out. A refusal of a new
 * request records the problems, and any other failure leaves the records
 * pending, because a request that fails may still have been applied. The same
 * changes sent for pending records resend their request, which finds out what
 * became of it. A refusal then leaves them pending, unless a new ORS ID picked
 * for the request has been taken, when the next request is to pick again.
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
      refuseInvalidWrite(CORRECTION_TYPE)
    ),
    response: { status: { 200: appliedResponseSchema } }
  },
  handler: applyCorrection(regAccredApi)
})
