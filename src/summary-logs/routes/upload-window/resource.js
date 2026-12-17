import Joi from 'joi'

import { invalidRequestRefusal } from '#common/helpers/json-api.js'
import {
  accreditationIdentifier,
  accreditationRelationshipSchema,
  registrationIdentifier,
  registrationRelationshipSchema
} from '#organisation-read-model/index.js'
import {
  SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON,
  SUMMARY_LOG_UPLOAD_WINDOW_STATUS
} from '#summary-logs/domain/upload-window.js'

/**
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
const idOf = ({ organisationNumber, registrationNumber, accredited, year }) =>
  [organisationNumber, registrationNumber, accredited && 'accreditations', year]
    .filter(Boolean)
    .join('/')

/**
 * What the window belongs to. No `links.related` yet: registrations and
 * accreditations are not served as resources.
 *
 * @param {SummaryLogUploadWindowKey} key
 */
const relationshipsOf = (key) =>
  key.accredited
    ? { accreditation: { data: accreditationIdentifier(key) } }
    : { registration: { data: registrationIdentifier(key) } }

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

export const windowResponseSchema = Joi.object({
  data: Joi.object({
    type: Joi.string()
      .valid(RESOURCE_TYPE)
      .required()
      .label('SummaryLogUploadWindowType'),
    id: Joi.string().required(),
    attributes: Joi.object({
      status: Joi.string()
        .valid(...Object.values(SUMMARY_LOG_UPLOAD_WINDOW_STATUS))
        .required()
        .label('SummaryLogUploadWindowStatus'),
      reason: Joi.string()
        .valid(...Object.values(SUMMARY_LOG_UPLOAD_WINDOW_CLOSED_REASON))
        .when('status', {
          is: SUMMARY_LOG_UPLOAD_WINDOW_STATUS.CLOSED,
          then: Joi.required(),
          otherwise: Joi.forbidden()
        })
        .label('SummaryLogUploadWindowClosedReason'),
      period: Joi.object({ to: Joi.string().isoDate().required() })
        .required()
        .label('SummaryLogUploadPeriod')
    })
      .required()
      .label('SummaryLogUploadWindowAttributes'),
    relationships: Joi.object({
      registration: registrationRelationshipSchema,
      accreditation: accreditationRelationshipSchema
    })
      .xor('registration', 'accreditation')
      .required()
      .label('SummaryLogUploadWindowRelationships'),
    links: Joi.object({ self: Joi.string().required() })
      .required()
      .label('SummaryLogUploadWindowLinks')
  })
    .required()
    .label('SummaryLogUploadWindow'),
  links: Joi.object({ self: Joi.string().required() })
    .required()
    .label('SummaryLogUploadWindowDocumentLinks')
}).label('SummaryLogUploadWindowDocument')

export const refuseInvalidRequest = invalidRequestRefusal(
  'The path does not name a registration and a year'
)
