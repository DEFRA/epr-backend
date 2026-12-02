import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { orsIdKey } from '#common/validation/overseas-site-schema.js'
import {
  ORGANISATION_NUMBER_PATTERN,
  REGISTRATION_NUMBER_PATTERN,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { jsonApiFailure } from './json-api.js'

/** @import { ValidationError } from 'joi' */
/** @import { FlagKey, OverseasSiteInvestigationFlag } from '../repository/port.js' */

export const RESOURCE_TYPE = 'overseasSiteInvestigationFlags'

export const flagsPath = '/overseas-site-investigation-flags'

/**
 * The address of a site's flag. It takes placeholders too, to give the route's
 * path.
 *
 * @param {Record<keyof FlagKey, string>} key
 */
export const addressOf = ({ organisationNumber, registrationNumber, orsId }) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/overseas-sites/${orsId}/investigation-flag`

export const flagPath = addressOf({
  organisationNumber: '{organisationNumber}',
  registrationNumber: '{registrationNumber}',
  orsId: '{orsId}'
})

/** @param {FlagKey} key */
export const idOf = ({ organisationNumber, registrationNumber, orsId }) =>
  `${organisationNumber}/${registrationNumber}/${orsId}`

/**
 * The flag as a JSON:API resource object.
 *
 * @param {OverseasSiteInvestigationFlag} flag
 */
export const toResource = (flag) => ({
  type: RESOURCE_TYPE,
  id: idOf(flag),
  links: { self: addressOf(flag) },
  attributes: {
    organisationNumber: flag.organisationNumber,
    registrationNumber: flag.registrationNumber,
    orsId: flag.orsId,
    note: flag.note,
    flaggedBy: flag.flaggedBy,
    flaggedAt: flag.flaggedAt.toISOString()
  }
})

/** The values that name a 2026 overseas site. */
export const flagKey = {
  organisationNumber: Joi.string()
    .pattern(ORGANISATION_NUMBER_PATTERN)
    .required(),
  registrationNumber: Joi.string()
    .pattern(REGISTRATION_NUMBER_PATTERN)
    .required(),
  orsId: orsIdKey.required()
}

/** The path that names a 2026 overseas site. */
export const flagKeySchema = Joi.object(flagKey)

/**
 * The key of the site that values from outside name, once they are valid.
 *
 * @param {Record<keyof FlagKey, string>} values
 * @returns {FlagKey}
 */
export const keyOf = ({ organisationNumber, registrationNumber, orsId }) => ({
  organisationNumber: toOrganisationNumber(organisationNumber),
  registrationNumber: toRegistrationNumber(registrationNumber),
  orsId
})

/** The failure for a site with no flag. */
export const noFlag = () =>
  jsonApiFailure(StatusCodes.NOT_FOUND, [
    {
      code: 'no-flag',
      title: 'This overseas site has no investigation flag'
    }
  ])

/** No route takes a query parameter. */
export const noQuerySchema = Joi.object({})

/**
 * A failed validation, which says what part of the request failed it.
 *
 * @typedef {Error & {
 *   output?: { payload?: { validation?: { source?: string } } }
 * }} ValidationFailure
 */

/** @param {ValidationFailure | undefined} error */
export const failedPartOf = (error) =>
  error?.output?.payload?.validation?.source

/** @param {ValidationFailure | undefined} error */
const invalidKey = (error) =>
  jsonApiFailure(StatusCodes.BAD_REQUEST, [
    {
      code: 'invalid-path',
      title: 'The path does not name a 2026 overseas site',
      detail: error?.message
    }
  ])

/** @param {ValidationFailure | undefined} error */
const unsupportedQuery = (error) =>
  jsonApiFailure(
    StatusCodes.BAD_REQUEST,
    /** @type {ValidationError} */ (error).details.map(({ path }) => ({
      code: 'unsupported-parameter',
      title: 'The route takes no query parameters',
      source: { parameter: String(path[0]) }
    }))
  )

/**
 * Refuses a request that carries a query parameter, or whose path names no
 * 2026 overseas site.
 *
 * @param {unknown} _request
 * @param {unknown} _h
 * @param {ValidationFailure | undefined} error
 */
export const refuseInvalidRequest = (_request, _h, error) => {
  throw failedPartOf(error) === 'query'
    ? unsupportedQuery(error)
    : invalidKey(error)
}
