import { describe, expect } from 'vitest'
import { randomUUID } from 'crypto'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { buildOrsIdCorrection } from './contract/test-data.js'

/** @import { OrsIdCorrection, OrsIdCorrectionsRepository } from './port.js' */

/**
 * A registration number no other test uses, so tests can share a store.
 *
 * @param {string} [prefix] - sorts the number among the others a test makes
 */
const uniqueRegistrationNumber = (prefix = 'R') =>
  toRegistrationNumber(
    `${prefix}${randomUUID().replaceAll('-', '').toUpperCase().slice(0, 16)}`
  )

/**
 * Compares the UTF-8 bytes, the way MongoDB orders strings.
 *
 * @param {string} a
 * @param {string} b
 */
const compareText = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))

/** @param {OrsIdCorrection[]} corrections */
const registrationNumbersOf = (corrections) =>
  corrections.map(({ registrationNumber }) => registrationNumber)

/**
 * @param {import('vitest').TestAPI<{ orsIdCorrectionsRepository: () => OrsIdCorrectionsRepository }>} it
 */
export const testOrsIdCorrectionsRepositoryContract = (it) => {
  describe('create and find', () => {
    it('finds a created correction', async ({ orsIdCorrectionsRepository }) => {
      const repository = orsIdCorrectionsRepository()
      const correction = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })

      const result = await repository.create(correction)

      expect(result).toStrictEqual({ outcome: 'created' })
      expect(await repository.find(correction)).toStrictEqual(correction)
    })

    it('finds nothing for a registration with no correction', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()

      expect(
        await repository.find({
          organisationNumber: toOrganisationNumber('500001'),
          registrationNumber: uniqueRegistrationNumber()
        })
      ).toBeNull()
    })

    it('finds nothing for the registration number under another organisation', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const correction = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.create(correction)

      expect(
        await repository.find({
          organisationNumber: toOrganisationNumber('500002'),
          registrationNumber: correction.registrationNumber
        })
      ).toBeNull()
    })

    it('refuses a second correction of the same registration, keeping the first', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const first = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.create(first)

      const result = await repository.create({
        ...first,
        changes: [{ copy: { year: 2028, siteId: 5 }, newOrsId: '009' }]
      })

      expect(result).toStrictEqual({ outcome: 'correction-exists' })
      expect(await repository.find(first)).toStrictEqual(first)
    })

    it('keeps its own copy of the correction it was given', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const correction = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      const original = structuredClone(correction)
      await repository.create(correction)

      correction.changes[0].newOrsId = '999'

      expect(await repository.find(original)).toStrictEqual(original)
    })
  })

  describe('list', () => {
    it('lists every correction by registration number', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const later = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber('R27Z')
      })
      const earlier = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber('R27Y')
      })
      await repository.create(later)
      await repository.create(earlier)

      const listed = await repository.list()

      expect(
        listed.filter(({ registrationNumber }) =>
          [earlier.registrationNumber, later.registrationNumber].includes(
            registrationNumber
          )
        )
      ).toStrictEqual([earlier, later])
      expect(registrationNumbersOf(listed)).toStrictEqual(
        registrationNumbersOf(listed).toSorted(compareText)
      )
    })
  })
}
