import Boom from '@hapi/boom'
import Joi from 'joi'

import {
  ORGANISATION_NUMBER_PATTERN,
  REGISTRATION_NUMBER_PATTERN,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { servesOrganisationOn } from '#organisation-read-model/index.js'
import { toCalendarDate } from '#common/helpers/date-formatter.js'

/**
 * @import { HapiRequest } from '#common/hapi-types.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { FindByYearOptions, Organisation as ReadModelOrganisation, Registration as ReadModelRegistration } from '#organisation-read-model/index.js'
 * @import { ManagedOrganisation, OrganisationLinkingRepository } from '#repositories/organisations/linking-port.js'
 *
 * @typedef {{ organisationNumber: OrganisationNumber }} OrganisationParams
 *
 * @typedef {OrganisationParams & { registrationNumber: RegistrationNumber }} RegistrationParams
 */

export const organisationPath = '/organisations/{organisationNumber}'
export const registrationPath = `${organisationPath}/registrations/{registrationNumber}`
export const accreditationPath = `${registrationPath}/accreditations/{year}`

export const organisationParams = {
  organisationNumber: Joi.string()
    .pattern(ORGANISATION_NUMBER_PATTERN)
    .custom(toOrganisationNumber)
    .required()
}
export const registrationParams = {
  ...organisationParams,
  registrationNumber: Joi.string()
    .pattern(REGISTRATION_NUMBER_PATTERN)
    .custom(toRegistrationNumber)
    .required()
}

/**
 * Finds the stored organisation a route names by its number. Only an
 * organisation the organisation read model serves can be found.
 *
 * @param {OrganisationLinkingRepository} organisationLinkingRepository
 * @param {OrganisationNumber} organisationNumber
 * @returns {Promise<ManagedOrganisation>}
 */
export async function findOrganisationByNumber(
  organisationLinkingRepository,
  organisationNumber
) {
  const organisation =
    await organisationLinkingRepository.findByOrganisationNumber(
      organisationNumber
    )
  if (
    !organisation ||
    !servesOrganisationOn(organisation, toCalendarDate(new Date()))
  ) {
    throw Boom.notFound('Organisation not found')
  }
  return organisation
}

/**
 * The organisation and registration the natural keys name, as the read model
 * shows them. Throws not found when the organisation does not hold the
 * registration. Given `year`, the registration must be approved at some point
 * in it, and only that year's accreditation is read.
 *
 * @param {HapiRequest & { params: RegistrationParams }} request
 * @param {FindByYearOptions} [options]
 * @returns {Promise<{ organisation: ReadModelOrganisation, registration: ReadModelRegistration }>}
 */
export async function findOrganisationAndRegistrationReadModels(
  request,
  options
) {
  const organisation = await findOrganisationReadModel(request, options)
  const { registrationNumber } = request.params

  if (!Object.hasOwn(organisation.registrations, registrationNumber)) {
    throw Boom.notFound('Registration not found')
  }

  return {
    organisation,
    registration: organisation.registrations[registrationNumber]
  }
}

/**
 * The organisation the natural key names, as the read model shows it, in
 * `year` when given. Throws not found when no organisation found for supplied
 * `params.organisationNumber`.
 *
 * Pass `year` whenever the route works in one: without it, every year is read,
 * including accreditations from Reg Accred once 2027 is open.
 *
 * @param {HapiRequest & { params: OrganisationParams }} request
 * @param {FindByYearOptions} [options]
 * @returns {Promise<ReadModelOrganisation>}
 */
export async function findOrganisationReadModel(
  { organisationReadRepository, params: { organisationNumber } },
  options
) {
  const organisation =
    await organisationReadRepository.findByOrganisationNumber(
      organisationNumber,
      options
    )
  if (!organisation) {
    throw Boom.notFound('Organisation not found')
  }
  return organisation
}
