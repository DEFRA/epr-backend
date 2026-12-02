import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { OverseasSiteInvestigationFlag } from '../port.js' */

/**
 * A made-up flag on one 2026 overseas site.
 *
 * @param {Partial<OverseasSiteInvestigationFlag>} [overrides]
 * @returns {OverseasSiteInvestigationFlag}
 */
export const buildOverseasSiteInvestigationFlag = (overrides = {}) => ({
  organisationNumber: toOrganisationNumber('500001'),
  registrationNumber: toRegistrationNumber('R26EX0000000001PL'),
  orsId: '001',
  note: 'Two applications name this site differently',
  flaggedBy: { id: 'user-1', email: 'flagger@example.com', name: 'A Flagger' },
  flaggedAt: new Date('2026-12-01T10:00:00.000Z'),
  ...overrides
})
