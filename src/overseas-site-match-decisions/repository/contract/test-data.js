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
  site: {
    name: 'Example Reprocessing Ltd',
    packagingWasteCategory: 'plastic',
    address: {
      line1: '1 Example Street',
      townOrCity: 'Exampleton',
      country: 'Examplestan'
    }
  },
  counterpart: [
    {
      year: 2027,
      applicationReference: 'APP-EXAMPLE-1',
      siteId: 1,
      orsId: '004',
      name: 'Example Reprocessing Ltd',
      packagingWasteCategory: 'plastic',
      address: { line1: '1 Example Street', country: 'Examplestan' }
    }
  ],
  reason: '',
  decidedBy: { id: 'user-1', email: 'decider@example.com', name: 'A Decider' },
  decidedAt: new Date('2026-12-01T10:00:00.000Z'),
  ...overrides
})
