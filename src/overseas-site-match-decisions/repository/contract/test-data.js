import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { Application, ApplicationSent, OverseasSiteMatchDecision } from '../port.js' */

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

/**
 * A made-up application that moved one copy onto the site's ORS ID, whose
 * outcome is not known yet.
 *
 * @param {Partial<ApplicationSent>} [overrides]
 * @returns {Application}
 */
export const buildPendingApplication = (overrides = {}) => ({
  status: 'pending',
  requestId: '6f1c2a54-9d7e-4b0a-8c3f-2e5d1a9b7c60',
  moves: [
    {
      copy: { year: 2027, applicationReference: 'APP-EXAMPLE-1', siteId: 1 },
      from: '101',
      to: '001'
    }
  ],
  appliedBy: { id: 'user-2', email: 'applier@example.com', name: 'An Applier' },
  appliedAt: new Date('2026-12-14T10:00:00.000Z'),
  ...overrides
})
