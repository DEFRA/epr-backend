import { randomUUID } from 'node:crypto'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { jsonApiFailure } from '#common/helpers/json-api-failure.js'
import {
  failedPartOf,
  refuseInvalidDocument
} from '#common/helpers/json-api.js'
import {
  RegistrationServiceRefusal,
  setRegistrationServiceOrsIds
} from '../registration-service-ors-ids.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { refuseInvalidRequest } from './resource.js'
import { assertSetsNone } from './write.js'
import { APPLIER_ATTRIBUTES } from './ors-id-changes.schema.js'

/** @import { Request, ResponseToolkit } from '@hapi/hapi' */
/** @import { HapiRequest, TypedLogger } from '#common/hapi-types.js' */
/** @import { JsonApiError } from '#common/helpers/json-api-failure.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { CorrectionRequest, CorrectionResult, CounterpartCopy, DecisionKey, OrsIdMove, OrsIdPair, OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

/** @typedef {Omit<DecisionKey, 'orsId'>} RegistrationKey */
/** @import { OrsIdCorrectionCall } from '../registration-service-ors-ids.js' */
/** @import { ValidationFailure } from '#common/helpers/json-api.js' */

/**
 * A change as a client asks for it: the ORS ID one copy has, as the change list
 * read it, or `null` where it has none, and the ORS ID it is to have. A `null`
 * new ORS ID asks for a new one, which moves the copy off an ORS ID a 2026 site
 * has.
 *
 * @typedef {{
 *   copy: CounterpartCopy
 *   currentOrsId: string | null
 *   newOrsId: string | null
 * }} AskedChange
 */

/**
 * The document that applies a registration's changes, or asks what applying
 * them would change.
 *
 * @typedef {{
 *   data: {
 *     type: string
 *     id?: unknown
 *     attributes: {
 *       organisationNumber: string
 *       registrationNumber: string
 *       changes: AskedChange[]
 *     }
 *   }
 * }} CorrectionDocument
 */

/**
 * A request to apply a registration's changes, or to preview them.
 *
 * @typedef {HapiRequest<CorrectionDocument> & {
 *   overseasSiteMatchDecisionsRepository: OverseasSiteMatchDecisionsRepository
 *   organisationReadRepository: OrganisationReadRepository
 * }} CorrectionHapiRequest
 */

/**
 * The registration that the values from outside name, once they are valid.
 *
 * @param {{ organisationNumber: string, registrationNumber: string }} values
 * @returns {RegistrationKey}
 */
export const registrationKeyOf = ({
  organisationNumber,
  registrationNumber
}) => ({
  organisationNumber: toOrganisationNumber(organisationNumber),
  registrationNumber: toRegistrationNumber(registrationNumber)
})

/** @param {string} type - the type the route takes */
const typeMismatch = (type) =>
  jsonApiFailure(StatusCodes.CONFLICT, [
    {
      code: 'type-mismatch',
      title: `The resource's type must be ${type}`,
      source: { pointer: '/data/type' }
    }
  ])

/**
 * Refuses a document whose resource is not of the route's type, that gives
 * the resource an id, or that sets who applied them and when.
 *
 * @param {CorrectionDocument['data']} data
 * @param {string} type
 */
export const assertIsCorrection = (data, type) => {
  if (data.type !== type) {
    throw typeMismatch(type)
  }
  if (Object.hasOwn(data, 'id')) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      {
        code: 'client-generated-id',
        title: 'A client cannot give the changes an id',
        source: { pointer: '/data/id' }
      }
    ])
  }
  assertSetsNone(data.attributes, APPLIER_ATTRIBUTES)
}

/** A document that gives its resource a type, whatever else it holds. */
const typedDocumentSchema = Joi.object({
  data: Joi.object({ type: Joi.string().required() }).unknown().required()
}).unknown()

/**
 * Refuses a document whose resource is not of the route's type, then one that
 * is not a valid correction, or else a request `refuseInvalidRequest`
 * refuses.
 *
 * @param {string} type
 */
export const refuseInvalidWrite =
  (type) =>
  /**
   * @param {Request} request
   * @param {ResponseToolkit} h
   * @param {ValidationFailure} failure
   * @returns {never}
   */
  (request, h, failure) => {
    if (failedPartOf(failure) !== 'payload') {
      return refuseInvalidRequest(request, h, failure)
    }
    const typed = typedDocumentSchema.validate(request.payload)
    if (!typed.error && typed.value.data.type !== type) {
      throw typeMismatch(type)
    }
    return refuseInvalidDocument(failure)
  }

/**
 * Refuses with a 503 where the connection to the registration service is not
 * configured.
 *
 * @param {RegAccredApiConfig} regAccredApi
 */
export const assertRegistrationServiceConfigured = (regAccredApi) => {
  if (!regAccredApi.sharedSecret) {
    throw jsonApiFailure(StatusCodes.SERVICE_UNAVAILABLE, [
      {
        code: 'registration-service-not-configured',
        title: 'The connection to the registration service is not configured'
      }
    ])
  }
}

/**
 * The move each change makes, once every one names a copy by its ORS ID, or a
 * 422 naming each change whose copy has none. The registration service changes
 * an ORS ID it is given, so it cannot reach a copy with no ORS ID.
 *
 * @param {AskedChange[]} changes
 * @returns {OrsIdMove[]}
 */
const namedMovesOf = (changes) => {
  /** @type {OrsIdMove[]} */
  const named = []
  /** @type {Omit<JsonApiError, 'status'>[]} */
  const unnamed = []
  changes.forEach(({ copy, currentOrsId, newOrsId }, index) => {
    if (currentOrsId === null) {
      unnamed.push({
        code: 'copy-has-no-ors-id',
        title: 'The copy has no ORS ID for the registration service to change',
        source: { pointer: `/data/attributes/changes/${index}` }
      })
    } else {
      named.push({ copy, from: currentOrsId, to: newOrsId })
    }
  })
  if (unnamed.length > 0) {
    throw jsonApiFailure(StatusCodes.UNPROCESSABLE_ENTITY, unnamed)
  }
  return named
}

/**
 * The moves the changes make, or a 422 where they leave nothing to change.
 *
 * @param {AskedChange[]} changes
 * @returns {OrsIdMove[]}
 */
export const movesOf = (changes) => {
  const moves = namedMovesOf(changes)
  if (moves.every(({ from, to }) => to === from)) {
    throw jsonApiFailure(StatusCodes.UNPROCESSABLE_ENTITY, [
      {
        code: 'nothing-to-change',
        title: 'Every copy already has the ORS ID the changes give it'
      }
    ])
  }
  return moves
}

/**
 * The pairs that make the moves, leaving out a move to the ORS ID a copy
 * already has and a pair already made. They are in order of the ORS IDs they
 * move, so the same moves in any order make the same request.
 *
 * The registration service applies a pair to every copy that holds its `from`,
 * but no pair reaches a copy whose move was left out. The admin UI sends only
 * changes that give a copy a different ORS ID, the registration service refuses
 * a `from` that two sites hold in one year, and there are no 2026 applications
 * for a pair to reach in another year.
 *
 * @param {OrsIdMove[]} moves
 * @returns {OrsIdPair[]}
 */
const pairsOf = (moves) => {
  /** @type {Map<string, OrsIdPair>} */
  const pairs = new Map()
  for (const { from, to: asked, picked } of moves) {
    const to = picked ?? asked
    if (to !== from) {
      pairs.set(JSON.stringify([from, to]), { from, to })
    }
  }
  return [...pairs]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, pair]) => pair)
}

/** Why every correction is made, for the registration service's audit entry. */
const REASON = 'ORS IDs aligned with the regulator-approved overseas site list'

/**
 * The request that makes the moves.
 *
 * @param {OrsIdMove[]} moves
 * @param {string} [requestId] - a new one unless given
 * @returns {CorrectionRequest}
 */
export const requestOf = (moves, requestId = randomUUID()) => ({
  requestId,
  pairs: pairsOf(moves),
  reason: REASON
})

/** @param {string[] | undefined} orsIds - the ORS IDs a problem is about */
const naming = (orsIds) => (orsIds?.length ? ` (${orsIds.join(', ')})` : '')

/**
 * The 422 that says why the registration service refused a request.
 *
 * @param {RegistrationServiceRefusal} refusal
 */
const refused = ({ title, problems }) =>
  jsonApiFailure(
    StatusCodes.UNPROCESSABLE_ENTITY,
    problems.map(({ code, detail, orsIds }) => ({
      code: 'registration-service-refused',
      title: 'The registration service refused the correction',
      detail: `${code}: ${detail ?? title}${naming(orsIds)}`
    }))
  )

/** The same request, sent again, finds out what became of it. */
const MAY_HAVE_CORRECTED =
  'Whether it corrected the ORS IDs is not known. Send the same changes again to find out.'

/**
 * Sends the request to the registration service, or with `dryRun` asks what it
 * would change. Its refusal becomes a 422 once `onRefusal` has dealt with it,
 * and any other failure becomes a 502.
 *
 * @param {RegAccredApiConfig} regAccredApi
 * @param {OrsIdCorrectionCall} call
 * @param {{
 *   dryRun: boolean
 *   logger: TypedLogger
 *   onRefusal?: (refusal: RegistrationServiceRefusal) => Promise<unknown>
 * }} options
 * @returns {Promise<CorrectionResult>}
 */
export const askRegistrationService = async (
  regAccredApi,
  call,
  { dryRun, logger, onRefusal }
) => {
  try {
    return await setRegistrationServiceOrsIds(regAccredApi, call, { dryRun })
  } catch (error) {
    if (error instanceof RegistrationServiceRefusal) {
      await onRefusal?.(error)
      throw refused(error)
    }
    logger.error({
      err: /** @type {Error} */ (error),
      message: `The registration service failed the ORS ID correction of registration ${call.registrationNumber}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
      }
    })
    throw jsonApiFailure(StatusCodes.BAD_GATEWAY, [
      {
        code: 'registration-service-failed',
        title: 'The registration service did not answer as it should',
        ...(dryRun ? {} : { detail: MAY_HAVE_CORRECTED })
      }
    ])
  }
}
