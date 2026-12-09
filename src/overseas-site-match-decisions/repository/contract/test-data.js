import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { OverseasSiteMatchDecision } from '../port.js' */

/**
 * A made-up decision that the site is the registration service's site on one
 * application.
 *
 * @param {Partial<OverseasSiteMatchDecision>} [overrides]
 * @returns {OverseasSiteMatchDecision}
 */
export const buildOverseasSiteMatchDecision = (overrides = {}) => ({
  organisationNumber: toOrganisationNumber('500001'),
  registrationNumber: toRegistrationNumber('R26EX0000000001PL'),
  orsId: '001',
  counterpart: [
    { year: 2027, applicationReference: 'APP-EXAMPLE-1', siteId: 1 }
  ],
  reason: '',
  decidedBy: { id: 'user-1', email: 'decider@example.com', name: 'A Decider' },
  decidedAt: new Date('2026-12-01T10:00:00.000Z'),
  ...overrides
})
