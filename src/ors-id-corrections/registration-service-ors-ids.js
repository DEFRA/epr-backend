import { withTraceId } from '@defra/hapi-tracing'
import Joi from 'joi'

import {
  REG_ACCRED_REQUEST_TIMEOUT_MS,
  signedHeaders
} from '#common/helpers/reg-accred-api.js'
import { getTracingHeaderName } from '#common/helpers/request-tracing.js'

/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { Corrector, OrsIdChange } from './repository/port.js' */

/**
 * One registration's ORS ID changes, and the person who makes them.
 *
 * @typedef {{
 *   registrationNumber: RegistrationNumber
 *   changes: OrsIdChange[]
 *   correctedBy: Corrector
 * }} OrsIdCorrectionRequest
 */

/**
 * What became of one site, as the registration service says.
 *
 * @typedef {{
 *   siteId: number
 *   previousOrsId: string | null
 *   orsId: string
 *   outcome: string
 * }} SiteOutcome
 */

/**
 * What the registration service changed, or with a dry run would change.
 * `changed` is false when every site already had the ORS ID asked for.
 *
 * @typedef {{ changed: boolean, sites: SiteOutcome[] }} RegistrationServiceOutcome
 */

/**
 * The registration service's refusal of a correction it found at fault, such
 * as one that would give two sites the same ORS ID. It changed nothing.
 */
export class RegistrationServiceRefusal extends Error {
  /**
   * @param {{
   *   status: number
   *   code: string
   *   title: string
   *   detail?: string
   *   siteIds?: number[]
   * }} problem
   */
  constructor({ status, code, title, detail, siteIds }) {
    super(title)
    this.name = 'RegistrationServiceRefusal'
    this.status = status
    this.code = code
    this.title = title
    if (detail !== undefined) {
      this.detail = detail
    }
    if (siteIds !== undefined) {
      this.siteIds = siteIds
    }
  }
}

/**
 * A correction this client cannot send, because it changes copies on
 * different applications that share a siteId, and the draft names a site by
 * its siteId alone. Nothing was sent.
 */
export class IndistinctSites extends Error {
  /** @param {number[]} siteIds - each siteId more than one copy shares */
  constructor(siteIds) {
    super(
      `The registration service cannot yet tell apart the copies of sites ${siteIds.join(', ')}`
    )
    this.name = 'IndistinctSites'
    this.siteIds = siteIds
  }
}

/**
 * The siteIds that more than one of the changes' copies share.
 *
 * @param {OrsIdChange[]} changes
 */
const sharedSiteIdsOf = (changes) => {
  const siteIds = changes.map(({ copy }) => copy.siteId)
  return [
    ...new Set(
      siteIds.filter((siteId, index) => siteIds.indexOf(siteId) !== index)
    )
  ]
}

/** Why every correction is made, for the registration service's audit entry. */
const REASON = 'Regulator-approved ORS ID alignment'

/** The statuses with which the registration service finds the request at fault. */
const REFUSAL_STATUSES = new Set([400, 404, 409, 422])

/** The registration service names a site by a string, which is its siteId. */
const siteRef = Joi.string().pattern(/^\d+$/)

/**
 * The result of RA-867's draft `PUT`, in the fields this client reads.
 *
 * @typedef {{
 *   changed: boolean
 *   sites: {
 *     siteRef: string
 *     previousOrsId: string | null
 *     orsId: string
 *     outcome: string
 *   }[]
 * }} DraftResult
 */

/**
 * The registration service asks callers to ignore fields they do not know,
 * and its outcomes are an open list.
 */
const resultSchema = Joi.object({
  changed: Joi.boolean().required(),
  sites: Joi.array()
    .items(
      Joi.object({
        siteRef: siteRef.required(),
        previousOrsId: Joi.string().allow(null).required(),
        orsId: Joi.string().required(),
        outcome: Joi.string().required()
      }).unknown(true)
    )
    .required()
}).unknown(true)

/**
 * A problem in RA-867's draft, in the fields this client reads.
 *
 * @typedef {{
 *   code: string
 *   title: string
 *   detail?: string
 *   siteRefs?: string[]
 * }} DraftProblem
 */

const problemSchema = Joi.object({
  code: Joi.string().required(),
  title: Joi.string().required(),
  detail: Joi.string(),
  siteRefs: Joi.array().items(siteRef)
}).unknown(true)

/**
 * The address and body of RA-867's draft `PUT`. The registration service has
 * yet to publish the endpoint, or to settle what names a site, so this is the
 * one place that changes when it does. A site is named by its siteId for now.
 *
 * @param {RegAccredApiConfig} config
 * @param {OrsIdCorrectionRequest} correction
 * @param {boolean} dryRun
 */
const draftRequestOf = (
  config,
  { registrationNumber, changes, correctedBy },
  dryRun
) => ({
  url: `${config.baseUrl}/admin/registrations/${registrationNumber}/overseas-sites/ors-ids?dryRun=${dryRun}`,
  body: {
    sites: changes.map(({ copy, newOrsId }) => ({
      siteRef: String(copy.siteId),
      orsId: newOrsId
    })),
    changedBy: {
      userId: correctedBy.id,
      displayName: correctedBy.name ?? correctedBy.email
    },
    reason: REASON
  }
})

/**
 * @param {Response} response
 * @returns {Promise<RegistrationServiceRefusal | null>}
 */
const refusalOf = async (response) => {
  if (
    !REFUSAL_STATUSES.has(response.status) ||
    !response.headers.get('content-type')?.includes('json')
  ) {
    return null
  }
  const { value, error } = problemSchema.validate(await response.json())
  if (error) {
    return null
  }
  /** @type {DraftProblem} */
  const problem = value
  return new RegistrationServiceRefusal({
    status: response.status,
    code: problem.code,
    title: problem.title,
    ...(problem.detail === undefined ? {} : { detail: problem.detail }),
    ...(problem.siteRefs === undefined
      ? {}
      : { siteIds: problem.siteRefs.map(Number) })
  })
}

/**
 * Sets the ORS IDs of one registration's sites in the registration service,
 * or with `dryRun` asks what that would change. Fails with `IndistinctSites`,
 * sending nothing, where the draft cannot name each copy apart. Fails with a
 * `RegistrationServiceRefusal` where the registration service finds the
 * correction at fault, and with an `Error` where it fails for any other
 * reason or does not answer within `timeoutMs`.
 *
 * @param {RegAccredApiConfig} config
 * @param {OrsIdCorrectionRequest} correction
 * @param {{ dryRun: boolean, timeoutMs?: number }} options
 * @returns {Promise<RegistrationServiceOutcome>}
 */
export const setRegistrationServiceOrsIds = async (
  config,
  correction,
  { dryRun, timeoutMs = REG_ACCRED_REQUEST_TIMEOUT_MS }
) => {
  const { registrationNumber } = correction
  const sharedSiteIds = sharedSiteIdsOf(correction.changes)
  if (sharedSiteIds.length > 0) {
    throw new IndistinctSites(sharedSiteIds)
  }
  const { url, body } = draftRequestOf(config, correction, dryRun)
  const response = await fetch(url, {
    method: 'PUT',
    headers: withTraceId(getTracingHeaderName(), {
      accept: 'application/json',
      'content-type': 'application/json',
      ...signedHeaders(config)
    }),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  })

  if (!response.ok) {
    const refusal = await refusalOf(response)
    throw (
      refusal ??
      new Error(
        `The registration service answered the ORS ID correction of registration ${registrationNumber} with ${response.status}`
      )
    )
  }

  const { value, error } = resultSchema.validate(await response.json())
  if (error) {
    throw new Error(
      `The registration service answered the ORS ID correction of registration ${registrationNumber} in a shape it does not publish: ${error.message}`
    )
  }
  /** @type {DraftResult} */
  const result = value
  return {
    changed: result.changed,
    sites: result.sites.map((site) => ({
      siteId: Number(site.siteRef),
      previousOrsId: site.previousOrsId,
      orsId: site.orsId,
      outcome: site.outcome
    }))
  }
}
