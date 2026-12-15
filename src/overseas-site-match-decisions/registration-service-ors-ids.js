import { StatusCodes } from 'http-status-codes'
import { withTraceId } from '@defra/hapi-tracing'
import Joi from 'joi'

import {
  REG_ACCRED_REQUEST_TIMEOUT_MS,
  signedHeaders
} from '#common/helpers/reg-accred-api.js'
import { getTracingHeaderName } from '#common/helpers/request-tracing.js'

/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { CorrectionRequest, CorrectionResult, DecisionMaker, RegistrationServiceProblem } from './repository/port.js' */

/**
 * One registration's request, and the person it is made for.
 *
 * @typedef {{
 *   registrationNumber: RegistrationNumber
 *   request: CorrectionRequest
 *   appliedBy: DecisionMaker
 * }} OrsIdCorrectionCall
 */

/**
 * The registration service's refusal of a request, such as one that would give
 * two sites the same ORS ID. It changed nothing.
 */
export class RegistrationServiceRefusal extends Error {
  /**
   * @param {{
   *   status: number
   *   title: string
   *   problems: RegistrationServiceProblem[]
   * }} refusal
   */
  constructor({ status, title, problems }) {
    super(title)
    this.name = 'RegistrationServiceRefusal'
    this.status = status
    this.title = title
    this.problems = problems
  }
}

/** The statuses with which the registration service can refuse a request. */
const REFUSAL_STATUSES = new Set([
  StatusCodes.BAD_REQUEST,
  StatusCodes.NOT_FOUND,
  StatusCodes.CONFLICT,
  StatusCodes.UNPROCESSABLE_ENTITY,
  StatusCodes.SERVICE_UNAVAILABLE
])

/**
 * The problem that says the registration changed while the request was being
 * applied. It changed nothing, and the same request is to be sent again.
 */
const CONCURRENT_CHANGE = 'concurrent_change'

/**
 * The problem a 503 names when the registration service is not set up to
 * correct ORS IDs. It changed nothing, and sending the request again fails the
 * same way until its settings change.
 */
const ALIGNMENT_UNAVAILABLE = 'alignment_unavailable'

/**
 * The registration service asks callers to ignore fields they do not know, and
 * its codes and outcomes are open lists.
 */
const problemSchema = Joi.object({
  code: Joi.string().required(),
  detail: Joi.string(),
  orsIds: Joi.array().items(Joi.string())
}).unknown(true)

const refusalSchema = Joi.object({
  title: Joi.string().required(),
  errors: Joi.array().items(problemSchema).min(1).required()
}).unknown(true)

/** A refusal that names only the rule of the domain model the request breaks. */
const brokenRuleSchema = Joi.object({
  title: Joi.string().required(),
  rule: Joi.string().required()
}).unknown(true)

const resultSchema = Joi.object({
  pairs: Joi.array()
    .items(
      Joi.object({
        from: Joi.string().required(),
        to: Joi.string().required(),
        outcome: Joi.string().required(),
        years: Joi.array().items(Joi.number().integer()).required()
      }).unknown(true)
    )
    .required(),
  released: Joi.array().items(Joi.string()).required(),
  warnings: Joi.array().items(problemSchema).required(),
  applications: Joi.array()
    .items(
      Joi.object({
        year: Joi.number().integer().required(),
        applicationReference: Joi.string().allow(null),
        accreditationNumber: Joi.string().allow(null)
      }).unknown(true)
    )
    .required()
}).unknown(true)

/**
 * @param {{ code: string, detail?: string, orsIds?: string[] }} problem
 * @returns {RegistrationServiceProblem}
 */
const toProblem = ({ code, detail, orsIds }) => ({
  code,
  ...(detail === undefined ? {} : { detail }),
  ...(orsIds === undefined ? {} : { orsIds })
})

/**
 * The title and problems an answer gives, or `null` where it gives none.
 *
 * @param {unknown} answer
 * @returns {{ title: string, problems: RegistrationServiceProblem[] } | null}
 */
const problemsIn = (answer) => {
  const listed = refusalSchema.validate(answer)
  if (!listed.error) {
    const { title, errors } = listed.value
    return { title, problems: errors.map(toProblem) }
  }
  const broken = brokenRuleSchema.validate(answer)
  if (!broken.error) {
    const { title, rule } = broken.value
    return { title, problems: [{ code: rule, detail: title }] }
  }
  return null
}

/**
 * Whether the problems, given with one of the statuses of a refusal, say the
 * registration service would refuse the same request again.
 *
 * @param {number} status
 * @param {RegistrationServiceProblem[]} problems
 */
const isRefusal = (status, problems) =>
  status === StatusCodes.SERVICE_UNAVAILABLE
    ? problems.every(({ code }) => code === ALIGNMENT_UNAVAILABLE)
    : problems.every(({ code }) => code !== CONCURRENT_CHANGE)

/**
 * @param {Response} response
 * @returns {Promise<RegistrationServiceRefusal | null>}
 */
const refusalOf = async (response) => {
  const { status, headers } = response
  if (
    !REFUSAL_STATUSES.has(status) ||
    !headers.get('content-type')?.includes('json')
  ) {
    return null
  }
  const given = problemsIn(await response.json())
  return given && isRefusal(status, given.problems)
    ? new RegistrationServiceRefusal({ status, ...given })
    : null
}

/**
 * @param {{
 *   pairs: { from: string, to: string, outcome: string, years: number[] }[]
 *   released: string[]
 *   warnings: RegistrationServiceProblem[]
 *   applications: {
 *     year: number
 *     applicationReference?: string | null
 *     accreditationNumber?: string | null
 *   }[]
 * }} result
 * @returns {CorrectionResult}
 */
const toResult = ({ pairs, released, warnings, applications }) => ({
  pairs: pairs.map(({ from, to, outcome, years }) => ({
    from,
    to,
    outcome,
    years
  })),
  released,
  warnings: warnings.map(toProblem),
  applications: applications.map(
    ({ year, applicationReference, accreditationNumber }) => ({
      year,
      ...(applicationReference ? { applicationReference } : {}),
      ...(accreditationNumber ? { accreditationNumber } : {})
    })
  )
})

/**
 * Has the registration service correct one registration's ORS IDs, or with
 * `dryRun` asks what that would change. Sending a request again with the same
 * `requestId` returns what the registration service did with it the first
 * time. Fails with a `RegistrationServiceRefusal` where the registration
 * service refuses the request and changed nothing, and with an `Error` where
 * it fails for any other reason or does not answer within `timeoutMs`, when
 * the same request is to be sent again.
 *
 * @param {RegAccredApiConfig} config
 * @param {OrsIdCorrectionCall} call
 * @param {{ dryRun: boolean, timeoutMs?: number }} options
 * @returns {Promise<CorrectionResult>}
 */
export const setRegistrationServiceOrsIds = async (
  config,
  { registrationNumber, request, appliedBy },
  { dryRun, timeoutMs = REG_ACCRED_REQUEST_TIMEOUT_MS }
) => {
  const response = await fetch(
    `${config.baseUrl}/admin/registrations/${registrationNumber}/overseas-sites/ors-ids?dryRun=${dryRun}`,
    {
      method: 'PUT',
      headers: withTraceId(getTracingHeaderName(), {
        accept: 'application/json',
        'content-type': 'application/json',
        ...signedHeaders(config, {
          user: { id: appliedBy.id, name: appliedBy.name ?? appliedBy.email }
        })
      }),
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(timeoutMs)
    }
  )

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
  return toResult(value)
}
