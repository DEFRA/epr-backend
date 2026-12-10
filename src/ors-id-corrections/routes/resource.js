import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from '#common/helpers/json-api.js'
import {
  ORGANISATION_NUMBER_PATTERN,
  REGISTRATION_NUMBER_PATTERN,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { ValidationError } from 'joi' */
/** @import { CorrectionKey, OrsIdCorrection } from '../repository/port.js' */

export const RESOURCE_TYPE = 'orsIdCorrections'

export const correctionsPath = '/ors-id-corrections'

export const PREVIEW_RESOURCE_TYPE = 'orsIdCorrectionPreviews'

export const previewsPath = '/ors-id-correction-previews'

/**
 * The address of a registration's correction. It takes placeholders too, to
 * give the route's path.
 *
 * @param {Record<keyof CorrectionKey, string>} key
 */
export const addressOf = ({ organisationNumber, registrationNumber }) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/ors-id-correction`

export const correctionPath = addressOf({
  organisationNumber: '{organisationNumber}',
  registrationNumber: '{registrationNumber}'
})

export const COMPLETION_RESOURCE_TYPE = 'orsIdCorrectionCompletions'

export const completionsPath = `${correctionPath}/completions`

/** @param {CorrectionKey} key */
export const idOf = ({ organisationNumber, registrationNumber }) =>
  `${organisationNumber}/${registrationNumber}`

/**
 * The attributes only a correction in its state has.
 *
 * @param {OrsIdCorrection} correction
 */
const outcomeAttributesOf = (correction) => {
  switch (correction.status) {
    case 'pending':
      return {}
    case 'corrected':
      return { sites: correction.sites }
    case 'confirmed':
      return {
        orsIdsFound: correction.orsIdsFound,
        confirmedBy: correction.confirmedBy,
        confirmedAt: correction.confirmedAt.toISOString()
      }
  }
}

/**
 * The correction as a JSON:API resource object.
 *
 * @param {OrsIdCorrection} correction
 */
export const toResource = (correction) => ({
  type: RESOURCE_TYPE,
  id: idOf(correction),
  links: { self: addressOf(correction) },
  attributes: {
    organisationNumber: correction.organisationNumber,
    registrationNumber: correction.registrationNumber,
    status: correction.status,
    changes: correction.changes,
    correctedBy: correction.correctedBy,
    correctedAt: correction.correctedAt.toISOString(),
    ...outcomeAttributesOf(correction)
  }
})

/** The values that name a registration. */
export const correctionKey = {
  organisationNumber: Joi.string()
    .pattern(ORGANISATION_NUMBER_PATTERN)
    .required(),
  registrationNumber: Joi.string()
    .pattern(REGISTRATION_NUMBER_PATTERN)
    .required()
}

/** The path that names a registration. */
export const correctionKeySchema = Joi.object(correctionKey)

/**
 * The key of the registration that values from outside name, once they are
 * valid.
 *
 * @param {Record<keyof CorrectionKey, string>} values
 * @returns {CorrectionKey}
 */
export const keyOf = ({ organisationNumber, registrationNumber }) => ({
  organisationNumber: toOrganisationNumber(organisationNumber),
  registrationNumber: toRegistrationNumber(registrationNumber)
})

/** The failure for a registration with no correction. */
export const noCorrection = () =>
  jsonApiFailure(StatusCodes.NOT_FOUND, [
    {
      code: 'no-correction',
      title: "The registration's ORS IDs have not been corrected"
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
      title: 'The path does not name a registration',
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
 * registration.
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
