import Joi from 'joi'

import { invalidRequestRefusal } from '#common/helpers/json-api.js'
import {
  accreditationIdentifier,
  accreditationRelationshipSchema
} from '#organisation-read-model/index.js'
import {
  PRN_ISSUING_WINDOW_CLOSED_REASON,
  PRN_ISSUING_WINDOW_STATUS
} from '#packaging-recycling-notes/domain/issuing-window.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { PrnIssuingWindow } from '#packaging-recycling-notes/domain/issuing-window.js'
 */

/**
 * @typedef {{
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   year: Year
 * }} PrnIssuingWindowKey
 */

export const RESOURCE_TYPE = 'prnIssuingWindows'

/**
 * Beside the accreditation's PRNs (ADR 0064).
 *
 * @param {PrnIssuingWindowKey} key
 */
const addressOf = ({ organisationNumber, registrationNumber, year }) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/accreditations/${year}/packaging-recycling-notes/issuing-window`

/**
 * @param {PrnIssuingWindowKey} key
 * @param {PrnIssuingWindow} window
 */
export const toResource = (key, window) => ({
  type: RESOURCE_TYPE,
  id: `${key.organisationNumber}/${key.registrationNumber}/${key.year}`,
  attributes: window,
  relationships: { accreditation: { data: accreditationIdentifier(key) } },
  links: { self: addressOf(key) }
})

export const windowResponseSchema = Joi.object({
  data: Joi.object({
    type: Joi.string()
      .valid(RESOURCE_TYPE)
      .required()
      .label('PrnIssuingWindowType'),
    id: Joi.string().required(),
    attributes: Joi.object({
      status: Joi.string()
        .valid(...Object.values(PRN_ISSUING_WINDOW_STATUS))
        .required()
        .label('PrnIssuingWindowStatus'),
      reason: Joi.string()
        .valid(...Object.values(PRN_ISSUING_WINDOW_CLOSED_REASON))
        .when('status', {
          is: PRN_ISSUING_WINDOW_STATUS.CLOSED,
          then: Joi.required(),
          otherwise: Joi.forbidden()
        })
        .label('PrnIssuingWindowClosedReason'),
      period: Joi.object({ to: Joi.string().isoDate().required() })
        .required()
        .label('PrnIssuingPeriod')
    })
      .required()
      .label('PrnIssuingWindowAttributes'),
    relationships: Joi.object({
      accreditation: accreditationRelationshipSchema.required()
    })
      .required()
      .label('PrnIssuingWindowRelationships'),
    links: Joi.object({ self: Joi.string().required() })
      .required()
      .label('PrnIssuingWindowLinks')
  })
    .required()
    .label('PrnIssuingWindow'),
  links: Joi.object({ self: Joi.string().required() })
    .required()
    .label('PrnIssuingWindowDocumentLinks')
}).label('PrnIssuingWindowDocument')

export const refuseInvalidRequest = invalidRequestRefusal(
  'The path does not name an accreditation'
)
