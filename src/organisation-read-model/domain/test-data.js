import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { REG_ACCRED_ACCREDITATION_YEAR } from './model.js'

/** @import { ExternalAccreditation } from './model.js' */
/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */

const ORGANISATION_NUMBER = toOrganisationNumber('500056')
const REGISTRATION_NUMBER = toRegistrationNumber('R26ER5000560000AL')

/**
 * @param {Partial<ExternalAccreditation>} [overrides]
 * @returns {ExternalAccreditation}
 */
export const buildExternalAccreditation = (overrides = {}) => ({
  organisationNumber: ORGANISATION_NUMBER,
  registrationNumber: REGISTRATION_NUMBER,
  year: REG_ACCRED_ACCREDITATION_YEAR,
  accreditationNumber: toAccreditationNumber('A27ER5000560000AL'),
  prnIssuance: { tonnageBand: 'up_to_500' },
  status: {
    current: 'approved',
    lastUpdatedAt: '2026-12-14T10:31:00.000Z',
    timeline: [{ status: 'approved', at: '2027-01-01T00:00:00.000Z' }]
  },
  ...overrides
})

/**
 * The dev route's request for an external accreditation: the registration
 * number and year that go in its path, and the payload that carries the rest.
 *
 * @param {Partial<ExternalAccreditation>} [overrides]
 */
export const buildExternalAccreditationPayload = (overrides = {}) => {
  const {
    registrationNumber,
    year,
    status: { current: _current, ...status },
    ...fields
  } = buildExternalAccreditation(overrides)
  return { registrationNumber, year, payload: { ...fields, status } }
}

/**
 * An external accreditation held by the given organisation, so the read model
 * serves it with that organisation rather than filtering it out.
 *
 * @param {{ organisationNumber: OrganisationNumber }} organisation
 * @param {Partial<ExternalAccreditation>} [overrides]
 * @returns {ExternalAccreditation}
 */
export const buildExternalAccreditationFor = (
  { organisationNumber },
  overrides = {}
) => buildExternalAccreditation({ organisationNumber, ...overrides })
