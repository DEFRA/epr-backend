import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import {
  failedPartOf,
  jsonApiFailure,
  unsupportedQuery
} from '#common/helpers/json-api.js'
import {
  SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON,
  SUMMARY_LOG_UPLOAD_WINDOW_STATUS
} from '#summary-logs/domain/upload-window.js'

/**
 * @import { ValidationFailure } from '#common/helpers/json-api.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { SummaryLogUploadWindow } from '#summary-logs/domain/upload-window.js'
 */

/**
 * @typedef {{
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   accredited: boolean,
 *   year: Year
 * }} SummaryLogUploadWindowKey
 */

export const RESOURCE_TYPE = 'summaryLogUploadWindows'

const REGISTRATIONS_TYPE = 'registrations'
const ACCREDITATIONS_TYPE = 'accreditations'
const INVALID_PATH = 'invalid-path'

/**
 * Beside the upload address of each kind (ADR 0064). It takes placeholders
 * too, to give the routes' paths.
 *
 * @param {Record<'organisationNumber' | 'registrationNumber', string> & {
 *   accredited: boolean,
 *   year: number | string
 * }} key
 */
export const addressOf = ({
  organisationNumber,
  registrationNumber,
  accredited,
  year
}) => {
  const registration = `/organisations/${organisationNumber}/registrations/${registrationNumber}`
  return accredited
    ? `${registration}/accreditations/${year}/summary-log-upload-window`
    : `${registration}/summary-log-upload-windows/${year}`
}

/** @param {boolean} accredited */
export const windowPath = (accredited) =>
  addressOf({
    organisationNumber: '{organisationNumber}',
    registrationNumber: '{registrationNumber}',
    accredited,
    year: '{year}'
  })

/**
 * Names the accreditation slot, as incomplete loads does, so the two windows
 * of a registration's year never share an id.
 *
 * @param {SummaryLogUploadWindowKey} key
 */
export const idOf = ({
  organisationNumber,
  registrationNumber,
  accredited,
  year
}) =>
  [organisationNumber, registrationNumber, accredited && 'accreditations', year]
    .filter(Boolean)
    .join('/')

/**
 * What the window belongs to. No `links.related` yet: registrations and
 * accreditations are not served as resources.
 *
 * @param {SummaryLogUploadWindowKey} key
 */
const relationshipsOf = ({
  organisationNumber,
  registrationNumber,
  accredited,
  year
}) =>
  accredited
    ? {
        accreditation: {
          data: {
            type: ACCREDITATIONS_TYPE,
            id: `${organisationNumber}/${registrationNumber}/${year}`
          }
        }
      }
    : {
        registration: {
          data: {
            type: REGISTRATIONS_TYPE,
            id: `${organisationNumber}/${registrationNumber}`
          }
        }
      }

/**
 * @param {SummaryLogUploadWindowKey} key
 * @param {SummaryLogUploadWindow} window
 */
export const toResource = (key, window) => ({
  type: RESOURCE_TYPE,
  id: idOf(key),
  attributes: window,
  relationships: relationshipsOf(key),
  links: { self: addressOf(key) }
})

/** @param {string} type */
const relatedOfType = (type) =>
  Joi.object({
    data: Joi.object({
      type: Joi.string().valid(type).required(),
      id: Joi.string().required()
    }).required()
  })

export const windowResponseSchema = Joi.object({
  data: Joi.object({
    type: Joi.string().valid(RESOURCE_TYPE).required(),
    id: Joi.string().required(),
    attributes: Joi.object({
      status: Joi.string()
        .valid(...Object.values(SUMMARY_LOG_UPLOAD_WINDOW_STATUS))
        .required(),
      reason: Joi.string()
        .valid(...Object.values(SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON))
        .when('status', {
          is: SUMMARY_LOG_UPLOAD_WINDOW_STATUS.CLOSED,
          then: Joi.required(),
          otherwise: Joi.forbidden()
        }),
      period: Joi.object({ to: Joi.string().isoDate().required() }).required()
    }).required(),
    relationships: Joi.object({
      registration: relatedOfType(REGISTRATIONS_TYPE),
      accreditation: relatedOfType(ACCREDITATIONS_TYPE)
    })
      .xor('registration', 'accreditation')
      .required(),
    links: Joi.object({ self: Joi.string().required() }).required()
  }).required(),
  links: Joi.object({ self: Joi.string().required() }).required()
})

/**
 * @param {unknown} _request
 * @param {unknown} _h
 * @param {ValidationFailure} failure
 * @returns {never}
 */
export const refuseInvalidRequest = (_request, _h, failure) => {
  throw failedPartOf(failure) === 'query'
    ? unsupportedQuery(failure)
    : jsonApiFailure(StatusCodes.BAD_REQUEST, [
        {
          code: INVALID_PATH,
          title: 'The path does not name a registration and a year',
          detail: failure.message
        }
      ])
}
