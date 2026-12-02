import Joi from 'joi'

import {
  ORGANISATION_NUMBER_PATTERN,
  REGISTRATION_NUMBER_PATTERN,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { orsIdKey } from './overseas-site-schema.js'

/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */

/**
 * A 2026 overseas site, named by its organisation, its registration and its
 * 2026 ORS ID.
 *
 * @typedef {{
 *   organisationNumber: OrganisationNumber
 *   registrationNumber: RegistrationNumber
 *   orsId: string
 * }} OverseasSiteKey
 */

/** The values that name a 2026 overseas site. */
export const overseasSiteKey = {
  organisationNumber: Joi.string()
    .pattern(ORGANISATION_NUMBER_PATTERN)
    .required(),
  registrationNumber: Joi.string()
    .pattern(REGISTRATION_NUMBER_PATTERN)
    .required(),
  orsId: orsIdKey.required()
}

export const overseasSiteKeySchema = Joi.object(overseasSiteKey)

/**
 * The key that values from outside name, once they are valid.
 *
 * @param {Record<keyof OverseasSiteKey, string>} values
 * @returns {OverseasSiteKey}
 */
export const toOverseasSiteKey = ({
  organisationNumber,
  registrationNumber,
  orsId
}) => ({
  organisationNumber: toOrganisationNumber(organisationNumber),
  registrationNumber: toRegistrationNumber(registrationNumber),
  orsId
})
