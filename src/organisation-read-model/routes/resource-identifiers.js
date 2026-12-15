import Joi from 'joi'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 */

const REGISTRATIONS_TYPE = 'registrations'
const ACCREDITATIONS_TYPE = 'accreditations'

/**
 * How a JSON:API resource refers to a registration (ADR 0064).
 *
 * @param {{ organisationNumber: OrganisationNumber, registrationNumber: RegistrationNumber }} registration
 */
export const registrationIdentifier = ({
  organisationNumber,
  registrationNumber
}) => ({
  type: REGISTRATIONS_TYPE,
  id: `${organisationNumber}/${registrationNumber}`
})

/**
 * How a JSON:API resource refers to a registration's accreditation in a year
 * (ADR 0064).
 *
 * @param {{ organisationNumber: OrganisationNumber, registrationNumber: RegistrationNumber, year: Year }} accreditation
 */
export const accreditationIdentifier = ({
  organisationNumber,
  registrationNumber,
  year
}) => ({
  type: ACCREDITATIONS_TYPE,
  id: `${organisationNumber}/${registrationNumber}/${year}`
})

/**
 * @param {string} type
 * @param {string} label
 */
const relationshipSchema = (type, label) =>
  Joi.object({
    data: Joi.object({
      type: Joi.string().valid(type).required().label(`${label}Type`),
      id: Joi.string().required()
    })
      .required()
      .label(`${label}Identifier`)
  }).label(`${label}Relationship`)

export const registrationRelationshipSchema = relationshipSchema(
  REGISTRATIONS_TYPE,
  'Registration'
)

export const accreditationRelationshipSchema = relationshipSchema(
  ACCREDITATIONS_TYPE,
  'Accreditation'
)
