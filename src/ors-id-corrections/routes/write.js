import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import {
  failedPartOf,
  jsonApiFailure,
  refuseInvalidDocument
} from '#common/helpers/json-api.js'
import {
  IndistinctSites,
  RegistrationServiceRefusal,
  setRegistrationServiceOrsIds
} from '../registration-service-ors-ids.js'
import { fetchRegistrationServiceApplications } from '#overseas-sites/index.js'
import { refuseInvalidRequest } from './resource.js'
import { CORRECTOR_ATTRIBUTES } from './write.schema.js'

/** @import { HapiRequest, HapiResponseToolkit, HumanCredentials, MachineCredentials, TypedLogger } from '#common/hapi-types.js' */
/** @import { JsonApiError } from '#common/helpers/json-api.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { CorrectionKey, Corrector, OrsIdChange, SiteCopy } from '../repository/port.js' */
/** @import { RegistrationServiceApplication } from '#overseas-sites/index.js' */
/** @import { OrsIdCorrectionRequest, RegistrationServiceOutcome } from '../registration-service-ors-ids.js' */
/** @import { ValidationFailure } from '#common/helpers/json-api.js' */

/**
 * The document that corrects a registration, or asks what that would change.
 *
 * @typedef {{
 *   data: {
 *     type: string
 *     id?: unknown
 *     attributes: {
 *       organisationNumber: string
 *       registrationNumber: string
 *       changes: OrsIdChange[]
 *     }
 *   }
 * }} CorrectionDocument
 */

/**
 * The person making the correction. The registration service records who
 * made it, so a machine is refused.
 *
 * @param {MachineCredentials | HumanCredentials} credentials
 * @returns {Corrector}
 */
export const correctorOf = (credentials) => {
  if ('isMachine' in credentials) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      { code: 'not-a-person', title: 'Only a person can correct ORS IDs' }
    ])
  }
  const { id, email, name } = credentials
  return { id, email, ...(name === undefined ? {} : { name }) }
}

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
 * the resource an id, or that sets who corrected and when.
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
        title: 'The server gives a correction its id',
        source: { pointer: '/data/id' }
      }
    ])
  }
  const set = CORRECTOR_ATTRIBUTES.filter((name) =>
    Object.hasOwn(data.attributes, name)
  )
  if (set.length > 0) {
    throw jsonApiFailure(
      StatusCodes.FORBIDDEN,
      set.map((name) => ({
        code: 'read-only-attribute',
        title: 'A client cannot set this attribute',
        source: { pointer: `/data/attributes/${name}` }
      }))
    )
  }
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
   * @param {HapiRequest} request
   * @param {HapiResponseToolkit} h
   * @param {ValidationFailure} [error]
   */
  (request, h, error) => {
    if (failedPartOf(error) !== 'payload') {
      return refuseInvalidRequest(request, h, error)
    }
    const typed = typedDocumentSchema.validate(request.payload)
    if (!typed.error && typed.value.data.type !== type) {
      throw typeMismatch(type)
    }
    return refuseInvalidDocument(request, h, error)
  }

/**
 * A 422 with the error on each change whose copy has one of the siteIds, or
 * once for the whole correction where none has.
 *
 * @param {Omit<JsonApiError, 'status' | 'source'>} error
 * @param {OrsIdChange[]} changes
 * @param {number[]} [siteIds]
 */
const unprocessable = (error, changes, siteIds = []) => {
  const named = changes.flatMap(({ copy }, index) =>
    siteIds.includes(copy.siteId) ? [index] : []
  )
  return jsonApiFailure(
    StatusCodes.UNPROCESSABLE_ENTITY,
    named.length > 0
      ? named.map((index) => ({
          ...error,
          source: { pointer: `/data/attributes/changes/${index}` }
        }))
      : [error]
  )
}

/**
 * @param {RegistrationServiceRefusal} refusal
 * @param {OrsIdChange[]} changes
 */
const refused = (refusal, changes) =>
  unprocessable(
    {
      code: 'registration-service-refused',
      title: 'The registration service refused the correction',
      detail: `${refusal.code}: ${refusal.detail ?? refusal.title}`
    },
    changes,
    refusal.siteIds
  )

/**
 * @param {IndistinctSites} indistinct
 * @param {OrsIdChange[]} changes
 */
const indistinct = ({ siteIds }, changes) =>
  unprocessable(
    {
      code: 'indistinct-sites',
      title: 'The registration service cannot yet tell these copies apart'
    },
    changes,
    siteIds
  )

/** A live call that fails may still have been applied, which a completion finds out. */
const MAY_HAVE_CORRECTED =
  'Whether it corrected the ORS IDs is not known. The correction stays pending until a completion finds out.'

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
 * What a read of the registration service found for one change's copy: the
 * ORS ID the copy has, or that it holds no such copy.
 *
 * @typedef {{ found: true, orsId: string | null } | { found: false }} CopyRead
 */

/**
 * @param {RegistrationServiceApplication[]} applications
 * @param {SiteCopy} copy
 * @returns {CopyRead}
 */
const readCopy = (applications, { year, applicationReference, siteId }) => {
  const site = applications
    .find(
      (application) =>
        application.year === year &&
        application.applicationReference === applicationReference
    )
    ?.overseasSites.find((overseasSite) => overseasSite.siteId === siteId)
  return site ? { found: true, orsId: site.orsId } : { found: false }
}

/**
 * Reads from the registration service the ORS ID each change's copy has now,
 * changing nothing. A failure becomes a 502.
 *
 * @param {RegAccredApiConfig} regAccredApi
 * @param {CorrectionKey} key
 * @param {OrsIdChange[]} changes
 * @param {TypedLogger} logger
 * @returns {Promise<CopyRead[]>}
 */
export const readCopies = async (regAccredApi, key, changes, logger) => {
  /** @type {RegistrationServiceApplication[] | null} */
  let applications
  try {
    applications = await fetchRegistrationServiceApplications(
      regAccredApi,
      key.organisationNumber,
      key.registrationNumber
    )
  } catch (error) {
    logger.error({
      err: /** @type {Error} */ (error),
      message: `The registration service failed the read of registration ${key.registrationNumber}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
      }
    })
    throw jsonApiFailure(StatusCodes.BAD_GATEWAY, [
      {
        code: 'registration-service-failed',
        title: 'The registration service did not answer as it should'
      }
    ])
  }
  return changes.map(({ copy }) => readCopy(applications ?? [], copy))
}

/**
 * Asks the registration service to set the ORS IDs, or with `dryRun` what
 * that would change. Its refusal becomes a 422 that says why, and any other
 * failure a 502.
 *
 * @param {RegAccredApiConfig} regAccredApi
 * @param {OrsIdCorrectionRequest} correction
 * @param {{ dryRun: boolean, logger: TypedLogger }} options
 * @returns {Promise<RegistrationServiceOutcome>}
 */
export const askRegistrationService = async (
  regAccredApi,
  correction,
  { dryRun, logger }
) => {
  assertRegistrationServiceConfigured(regAccredApi)
  try {
    return await setRegistrationServiceOrsIds(regAccredApi, correction, {
      dryRun
    })
  } catch (error) {
    if (error instanceof RegistrationServiceRefusal) {
      throw refused(error, correction.changes)
    }
    if (error instanceof IndistinctSites) {
      throw indistinct(error, correction.changes)
    }
    logger.error({
      err: /** @type {Error} */ (error),
      message: `The registration service failed the ORS ID correction of registration ${correction.registrationNumber}`,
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
