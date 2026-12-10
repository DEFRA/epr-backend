import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { OrsIdCorrection } from '../port.js' */

/**
 * A made-up correction of two copies on one application.
 *
 * @param {Partial<OrsIdCorrection>} [overrides]
 * @returns {OrsIdCorrection}
 */
export const buildOrsIdCorrection = (overrides = {}) => ({
  organisationNumber: toOrganisationNumber('500001'),
  registrationNumber: toRegistrationNumber('R27EX0000000001PL'),
  changes: [
    {
      copy: { year: 2027, applicationReference: 'APP-EXAMPLE-1', siteId: 1 },
      newOrsId: '004'
    },
    { copy: { year: 2027, siteId: 2 }, newOrsId: null }
  ],
  sites: [
    { siteId: 1, previousOrsId: '002', orsId: '004', outcome: 'corrected' },
    { siteId: 2, previousOrsId: '004', orsId: '011', outcome: 'generated' }
  ],
  correctedBy: { id: 'user-1', email: 'admin@example.com', name: 'An Admin' },
  correctedAt: new Date('2026-12-10T10:00:00.000Z'),
  ...overrides
})
