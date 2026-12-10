import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { AnsweredCorrection, ConfirmedCorrection, OrsIdCorrection, OrsIdCorrectionsRepository, PendingCorrection } from '../port.js' */

/**
 * A made-up correction of two copies on one application, sent and not yet
 * answered.
 *
 * @param {Partial<PendingCorrection>} [overrides]
 * @returns {PendingCorrection}
 */
export const buildPendingCorrection = (overrides = {}) => ({
  status: 'pending',
  organisationNumber: toOrganisationNumber('500001'),
  registrationNumber: toRegistrationNumber('R27EX0000000001PL'),
  changes: [
    {
      copy: { year: 2027, applicationReference: 'APP-EXAMPLE-1', siteId: 1 },
      newOrsId: '004',
      previousOrsId: '002'
    },
    { copy: { year: 2027, siteId: 2 }, newOrsId: null, previousOrsId: '004' }
  ],
  correctedBy: { id: 'user-1', email: 'admin@example.com', name: 'An Admin' },
  correctedAt: new Date('2026-12-10T10:00:00.000Z'),
  ...overrides
})

/**
 * The made-up correction, as the registration service answered it.
 *
 * @param {Partial<AnsweredCorrection>} [overrides]
 * @returns {AnsweredCorrection}
 */
export const buildOrsIdCorrection = (overrides = {}) => ({
  ...buildPendingCorrection(),
  status: 'corrected',
  sites: [
    { siteId: 1, previousOrsId: '002', orsId: '004', outcome: 'corrected' },
    { siteId: 2, previousOrsId: '004', orsId: '011', outcome: 'generated' }
  ],
  ...overrides
})

/**
 * The made-up correction, as a person completed it from a read of the
 * registration service.
 *
 * @param {Partial<ConfirmedCorrection>} [overrides]
 * @returns {ConfirmedCorrection}
 */
export const buildConfirmedCorrection = (overrides = {}) => ({
  ...buildPendingCorrection(),
  status: 'confirmed',
  orsIdsFound: [
    {
      copy: { year: 2027, applicationReference: 'APP-EXAMPLE-1', siteId: 1 },
      orsId: '004'
    },
    { copy: { year: 2027, siteId: 2 }, orsId: '011' }
  ],
  confirmedBy: { id: 'user-2', email: 'checker@example.com' },
  confirmedAt: new Date('2026-12-10T11:00:00.000Z'),
  ...overrides
})

/**
 * Stores a correction in whatever state it is in, the way the routes reach
 * that state: created pending, then completed.
 *
 * @param {OrsIdCorrectionsRepository} repository
 * @param {OrsIdCorrection} correction
 */
export const storeCorrection = async (repository, correction) => {
  const { organisationNumber, registrationNumber, changes } = correction
  await repository.create({
    status: 'pending',
    organisationNumber,
    registrationNumber,
    changes,
    correctedBy: correction.correctedBy,
    correctedAt: correction.correctedAt
  })
  if (correction.status !== 'pending') {
    await repository.complete(correction)
  }
}
