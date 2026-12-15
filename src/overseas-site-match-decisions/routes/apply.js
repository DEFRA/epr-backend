import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { RegistrationServiceRefusal } from '../registration-service-ors-ids.js'
import {
  askRegistrationService,
  assertIsCorrection,
  assertRegistrationServiceConfigured,
  correctionOf,
  refuseInvalidWrite,
  refused,
  registrationKeyOf
} from './ors-id-changes.js'
import { correctionDocumentSchema } from './ors-id-changes.schema.js'
import { CORRECTION_TYPE, correctionsPath, toResource } from './resource.js'
import { appliedResponseSchema } from './response.schema.js'
import { decisionMakerOf } from './write.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit, TypedLogger } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { Application, ApplicationSent, CorrectionRequest, CorrectionResult, OrsIdMove, OverseasSiteMatchDecisionsRepository, OverseasSiteRecord } from '../repository/port.js' */
/** @import { CorrectionDocument, OrsIdChange, RegistrationKey } from './ors-id-changes.js' */

/**
 * A request to send, who it is sent for and when, and whether it was sent
 * before.
 *
 * @typedef {{
 *   request: CorrectionRequest
 *   appliedBy: ApplicationSent['appliedBy']
 *   appliedAt: Date
 *   isResend: boolean
 * }} Sending
 */

/**
 * The 2026 ORS ID whose site records a change: the ORS ID the copy takes, or
 * the one it gives up when the registration service is to give it a new one.
 *
 * @param {OrsIdChange} change
 */
const siteOrsIdOf = ({ currentOrsId, newOrsId }) => newOrsId ?? currentOrsId

/** @param {OrsIdChange} change */
const moveOf = ({ copy, currentOrsId, newOrsId }) => ({
  copy,
  from: currentOrsId,
  to: newOrsId
})

/**
 * Each 2026 ORS ID whose site records the changes, with the moves it records.
 *
 * @param {OrsIdChange[]} changes
 * @returns {Map<string, OrsIdMove[]>}
 */
const movesBySite = (changes) => {
  /** @type {Map<string, OrsIdMove[]>} */
  const moves = new Map()
  for (const change of changes) {
    const orsId = siteOrsIdOf(change)
    moves.set(orsId, [...(moves.get(orsId) ?? []), moveOf(change)])
  }
  return moves
}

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
 * A pending application of the request that sent exactly these changes, when
 * the registration has one.
 *
 * @param {OverseasSiteRecord[]} records - the registration's records
 * @param {OrsIdChange[]} changes
 */
const pendingSendingOf = (records, changes) => {
  const asked = changes.map(moveOf)
  const pendingByRequest = Map.groupBy(
    records.flatMap(({ application }) =>
      application?.status === 'pending' ? [application] : []
    ),
    ({ requestId }) => requestId
  )
  const sentBefore = [...pendingByRequest.values()].find((applications) =>
    areSameMoves(
      applications.flatMap(({ moves }) => moves),
      asked
    )
  )
  return sentBefore?.[0] ?? null
}

/**
 * The request that sends the changes: the pending one that sent them before,
 * in the name of whoever sent it, or else a new one.
 *
 * @param {OverseasSiteRecord[]} records - the registration's records
 * @param {{ changes: OrsIdChange[], request: CorrectionRequest }} correction
 * @param {ApplicationSent['appliedBy']} appliedBy
 * @returns {Sending}
 */
const sendingOf = (records, { changes, request }, appliedBy) => {
  const pending = pendingSendingOf(records, changes)
  return pending
    ? {
        request: { ...request, requestId: pending.requestId },
        appliedBy: pending.appliedBy,
        appliedAt: pending.appliedAt,
        isResend: true
      }
    : { request, appliedBy, appliedAt: new Date(), isResend: false }
}

/**
 * Records, on each site the changes move, the application of its moves.
 *
 * @param {OverseasSiteMatchDecisionsRepository} repository
 * @param {RegistrationKey} registration
 * @param {Map<string, OrsIdMove[]>} moves
 * @param {(siteMoves: OrsIdMove[]) => Application} applicationOf
 */
const recordOnEachSite = (repository, registration, moves, applicationOf) =>
  Promise.all(
    [...moves]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([orsId, siteMoves]) =>
        repository.recordApplication(
          { ...registration, orsId },
          applicationOf(siteMoves)
        )
      )
  )

/**
 * The records of the registration's sites.
 *
 * @param {OverseasSiteMatchDecisionsRepository} repository
 * @param {RegistrationKey} registration
 */
const recordsOfRegistration = async (repository, registration) =>
  (await repository.list()).filter(
    (site) =>
      site.organisationNumber === registration.organisationNumber &&
      site.registrationNumber === registration.registrationNumber
  )

/**
 * Asks the registration service to apply the request. A refusal of a new
 * request is recorded on each site before it is refused to the client.
 *
 * @param {RegAccredApiConfig} regAccredApi
 * @param {RegistrationKey} registration
 * @param {Sending} sending
 * @param {(outcomeOf: (sent: ApplicationSent) => Application) => Promise<OverseasSiteRecord[]>} record
 * @param {TypedLogger} logger
 * @returns {Promise<CorrectionResult>}
 */
const sendToRegistrationService = async (
  regAccredApi,
  registration,
  sending,
  record,
  logger
) => {
  try {
    return await askRegistrationService(
      regAccredApi,
      {
        registrationNumber: registration.registrationNumber,
        request: sending.request,
        appliedBy: sending.appliedBy
      },
      { dryRun: false, logger }
    )
  } catch (error) {
    if (error instanceof RegistrationServiceRefusal) {
      if (!sending.isResend) {
        await record((application) => ({
          ...application,
          status: 'refused',
          problems: error.problems
        }))
      }
      throw refused(error)
    }
    throw error
  }
}

/**
 * @param {RegAccredApiConfig} regAccredApi
 */
const applyCorrection =
  (regAccredApi) =>
  /**
   * @param {HapiRequest<CorrectionDocument> & {
   *   overseasSiteMatchDecisionsRepository: OverseasSiteMatchDecisionsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  async (request, h) => {
    const { overseasSiteMatchDecisionsRepository, payload, auth, logger } =
      request
    const { data } = payload
    assertIsCorrection(data, CORRECTION_TYPE)
    const registration = registrationKeyOf(data.attributes)
    const appliedBy = decisionMakerOf(auth.credentials)
    assertRegistrationServiceConfigured(regAccredApi)
    const correction = correctionOf(data.attributes.changes)

    const records = await recordsOfRegistration(
      overseasSiteMatchDecisionsRepository,
      registration
    )
    const sending = sendingOf(records, correction, appliedBy)
    const moves = movesBySite(correction.changes)
    /** @param {(sent: ApplicationSent) => Application} outcomeOf */
    const record = (outcomeOf) =>
      recordOnEachSite(
        overseasSiteMatchDecisionsRepository,
        registration,
        moves,
        (siteMoves) =>
          outcomeOf({
            requestId: sending.request.requestId,
            moves: siteMoves,
            appliedBy: sending.appliedBy,
            appliedAt: sending.appliedAt
          })
      )

    await record((application) => ({ ...application, status: 'pending' }))
    const result = await sendToRegistrationService(
      regAccredApi,
      registration,
      sending,
      record,
      logger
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
          requestId: sending.request.requestId,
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
 * became of it, and a refusal then leaves them pending.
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
