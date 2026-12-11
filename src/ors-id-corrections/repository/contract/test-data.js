import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { AnsweredCorrection, OrsIdCorrection, OrsIdCorrectionsRepository, PendingCorrection } from '../port.js' */

/** The year of the applications the made-up correction changes. */
const YEAR = 2027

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
      currentOrsId: '002',
      newOrsId: '004'
    },
    { copy: { year: 2027, siteId: 2 }, currentOrsId: '004', newOrsId: null }
  ],
  request: {
    requestId: '6f1c2b9e-3d4a-4e5f-8a7b-9c0d1e2f3a4b',
    pairs: [
      { from: '002', to: '004' },
      { from: '004', to: null }
    ],
    reason: 'ORS IDs aligned with the regulator-approved overseas site list'
  },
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
  result: {
    pairs: [
      { from: '002', to: '004', outcome: 'corrected', years: [YEAR] },
      { from: '004', to: '011', outcome: 'generated', years: [YEAR - 1, YEAR] }
    ],
    released: ['009'],
    warnings: [
      {
        code: 'duplicate_ors_id',
        detail: 'Two sites hold 007',
        orsIds: ['007']
      },
      { code: 'no_ors_id' }
    ],
    applications: [
      {
        year: 2027,
        applicationReference: 'APP-EXAMPLE-1',
        accreditationNumber: 'A27EX0000000001PL'
      },
      { year: 2027 }
    ]
  },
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
  if (correction.status === 'pending') {
    await repository.create(correction)
    return
  }
  const { result: _result, ...sent } = correction
  await repository.create({ ...sent, status: 'pending' })
  await repository.complete(correction)
}
