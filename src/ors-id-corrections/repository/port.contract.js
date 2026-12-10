import { describe, expect } from 'vitest'
import { randomUUID } from 'crypto'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  buildConfirmedCorrection,
  buildOrsIdCorrection,
  buildPendingCorrection,
  storeCorrection
} from './contract/test-data.js'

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
      const correction = buildPendingCorrection({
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
      const correction = buildPendingCorrection({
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
      const first = buildPendingCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.create(first)

      const result = await repository.create({
        ...first,
        changes: [
          {
            copy: { year: 2028, siteId: 5 },
            newOrsId: '009',
            previousOrsId: null
          }
        ]
      })

      expect(result).toStrictEqual({ outcome: 'correction-exists' })
      expect(await repository.find(first)).toStrictEqual(first)
    })

    it('keeps its own copy of the correction it was given', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const correction = buildPendingCorrection({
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
      const latest = buildConfirmedCorrection({
        registrationNumber: uniqueRegistrationNumber('R27Z')
      })
      const later = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber('R27Y')
      })
      const earlier = buildPendingCorrection({
        registrationNumber: uniqueRegistrationNumber('R27X')
      })
      await storeCorrection(repository, latest)
      await storeCorrection(repository, later)
      await storeCorrection(repository, earlier)
      const mine = [earlier, later, latest]

      const listed = await repository.list()

      expect(
        listed.filter(({ registrationNumber }) =>
          registrationNumbersOf(mine).includes(registrationNumber)
        )
      ).toStrictEqual(mine)
      expect(registrationNumbersOf(listed)).toStrictEqual(
        registrationNumbersOf(listed).toSorted(compareText)
      )
    })
  })

  describe('complete', () => {
    it('replaces a pending correction with what the registration service answered', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const answered = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await storeCorrection(repository, { ...answered, status: 'pending' })

      await repository.complete(answered)

      expect(await repository.find(answered)).toStrictEqual(answered)
    })

    it('replaces a pending correction with what a person confirmed', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const confirmed = buildConfirmedCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await storeCorrection(repository, { ...confirmed, status: 'pending' })

      await repository.complete(confirmed)

      expect(await repository.find(confirmed)).toStrictEqual(confirmed)
    })
  })

  describe('a correction with its outcome', () => {
    it('is not replaced by another outcome', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const answered = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await storeCorrection(repository, answered)

      await repository.complete(
        buildConfirmedCorrection({
          registrationNumber: answered.registrationNumber
        })
      )

      expect(await repository.find(answered)).toStrictEqual(answered)
    })

    it('is not removed', async ({ orsIdCorrectionsRepository }) => {
      const repository = orsIdCorrectionsRepository()
      const answered = buildOrsIdCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await storeCorrection(repository, answered)

      await repository.remove(answered)

      expect(await repository.find(answered)).toStrictEqual(answered)
    })
  })

  describe('remove', () => {
    it('takes a registration’s correction away, so it can be created again', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const pending = buildPendingCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.create(pending)

      await repository.remove(pending)

      expect(await repository.find(pending)).toBeNull()
      expect(await repository.create(pending)).toStrictEqual({
        outcome: 'created'
      })
    })

    it('leaves another registration’s correction', async ({
      orsIdCorrectionsRepository
    }) => {
      const repository = orsIdCorrectionsRepository()
      const kept = buildPendingCorrection({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.create(kept)

      await repository.remove({
        organisationNumber: toOrganisationNumber('500002'),
        registrationNumber: kept.registrationNumber
      })

      expect(await repository.find(kept)).toStrictEqual(kept)
    })
  })
}
