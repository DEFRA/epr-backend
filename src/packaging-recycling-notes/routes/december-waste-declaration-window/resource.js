import Joi from 'joi'

import { invalidRequestRefusal } from '#common/helpers/json-api.js'
import {
  accreditationIdentifier,
  accreditationRelationshipSchema
} from '#organisation-read-model/index.js'
import {
  DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON,
  DECEMBER_WASTE_DECLARATION_WINDOW_STATUS
} from '#packaging-recycling-notes/domain/december-waste-window.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { DecemberWasteDeclarationWindow } from '#packaging-recycling-notes/domain/december-waste-window.js'
 */

/**
 * @typedef {{
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   year: Year
 * }} DecemberWasteDeclarationWindowKey
 */

export const RESOURCE_TYPE = 'decemberWasteDeclarationWindows'

/**
 * Beside the accreditation's PRNs (ADR 0064).
 *
 * @param {DecemberWasteDeclarationWindowKey} key
 */
const addressOf = ({ organisationNumber, registrationNumber, year }) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/accreditations/${year}/packaging-recycling-notes/december-waste-declaration-window`

/**
 * @param {DecemberWasteDeclarationWindowKey} key
 * @param {DecemberWasteDeclarationWindow} window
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
      .label('DecemberWasteDeclarationWindowType'),
    id: Joi.string().required(),
    attributes: Joi.object({
      status: Joi.string()
        .valid(...Object.values(DECEMBER_WASTE_DECLARATION_WINDOW_STATUS))
        .required()
        .label('DecemberWasteDeclarationWindowStatus'),
      reason: Joi.string()
        .valid(
          ...Object.values(DECEMBER_WASTE_DECLARATION_WINDOW_CLOSED_REASON)
        )
        .when('status', {
          is: DECEMBER_WASTE_DECLARATION_WINDOW_STATUS.CLOSED,
          then: Joi.required(),
          otherwise: Joi.forbidden()
        })
        .label('DecemberWasteDeclarationWindowClosedReason'),
      period: Joi.object({
        from: Joi.string().isoDate().required(),
        to: Joi.string().isoDate().required()
      })
        .required()
        .label('DecemberWasteDeclarationPeriod')
    })
      .required()
      .label('DecemberWasteDeclarationWindowAttributes'),
    relationships: Joi.object({
      accreditation: accreditationRelationshipSchema.required()
    })
      .required()
      .label('DecemberWasteDeclarationWindowRelationships'),
    links: Joi.object({ self: Joi.string().required() })
      .required()
      .label('DecemberWasteDeclarationWindowLinks')
  })
    .required()
    .label('DecemberWasteDeclarationWindow'),
  links: Joi.object({ self: Joi.string().required() })
    .required()
    .label('DecemberWasteDeclarationWindowDocumentLinks')
}).label('DecemberWasteDeclarationWindowDocument')

export const refuseInvalidRequest = invalidRequestRefusal(
  'The path does not name an accreditation'
)
