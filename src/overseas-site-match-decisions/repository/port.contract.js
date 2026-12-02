import { describe, expect } from 'vitest'
import { randomUUID } from 'crypto'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { buildOverseasSiteMatchDecision } from './contract/test-data.js'

/** @import { OverseasSiteMatchDecision, OverseasSiteMatchDecisionsRepository } from './port.js' */

/**
 * A registration number no other test uses, so tests can share a store.
 *
 * @param {string} [suffix]
 */
const uniqueRegistrationNumber = (suffix = '') =>
  toRegistrationNumber(
    `R${randomUUID().replaceAll('-', '').toUpperCase().slice(0, 16)}${suffix}`
  )

/**
 * @param {import('vitest').TestAPI<{ overseasSiteMatchDecisionsRepository: () => OverseasSiteMatchDecisionsRepository }>} it
 */
export const testOverseasSiteMatchDecisionsRepositoryContract = (it) => {
  describe('record and find', () => {
    it('finds a recorded decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = buildOverseasSiteMatchDecision({
        registrationNumber: uniqueRegistrationNumber()
      })

      const result = await repository.record(decision)

      expect(result).toEqual({ replaced: false })
      expect(await repository.find(decision)).toEqual(decision)
    })

    it('finds nothing for a site with no decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()

      expect(
        await repository.find({
          organisationNumber: toOrganisationNumber('500001'),
          registrationNumber: uniqueRegistrationNumber(),
          orsId: '001'
        })
      ).toBeNull()
    })

    it('replaces the decision for the same site', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const replacement = buildOverseasSiteMatchDecision({
        registrationNumber,
        counterpart: [],
        reason: 'The registration service holds no such site',
        decidedAt: new Date('2026-12-02T10:00:00.000Z')
      })
      await repository.record(
        buildOverseasSiteMatchDecision({ registrationNumber })
      )

      const result = await repository.record(replacement)

      expect(result).toEqual({ replaced: true })
      expect(await repository.find(replacement)).toEqual(replacement)
    })

    it('drops a reason the replacement does not give', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const replacement = buildOverseasSiteMatchDecision({ registrationNumber })
      await repository.record(
        buildOverseasSiteMatchDecision({
          registrationNumber,
          reason: 'Checked'
        })
      )

      await repository.record(replacement)

      expect(await repository.find(replacement)).toEqual(replacement)
    })

    it('keeps decisions for other sites in the registration apart', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const one = buildOverseasSiteMatchDecision({
        registrationNumber,
        orsId: '001'
      })
      await repository.record(one)
      await repository.record(
        buildOverseasSiteMatchDecision({
          registrationNumber,
          orsId: '002',
          counterpart: []
        })
      )

      expect(await repository.find(one)).toEqual(one)
    })

    it('finds nothing for the site under another organisation', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = buildOverseasSiteMatchDecision({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.record(decision)

      expect(
        await repository.find({
          ...decision,
          organisationNumber: toOrganisationNumber('500002')
        })
      ).toBeNull()
    })

    it('hands back a copy that changing does not change the store', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = buildOverseasSiteMatchDecision({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.record(decision)

      const found = await repository.find(decision)
      found?.counterpart.pop()

      expect(await repository.find(decision)).toEqual(decision)
    })
  })

  describe('remove', () => {
    it('removes a decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = buildOverseasSiteMatchDecision({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.record(decision)

      const result = await repository.remove(decision)

      expect(result).toEqual({ removed: true })
      expect(await repository.find(decision)).toBeNull()
    })

    it('says nothing was removed for a site with no decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()

      expect(
        await repository.remove({
          organisationNumber: toOrganisationNumber('500001'),
          registrationNumber: uniqueRegistrationNumber(),
          orsId: '001'
        })
      ).toEqual({ removed: false })
    })
  })

  describe('list', () => {
    it('lists each decision once, by registration number and then by ORS ID', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const laterRegistrationNumber = toRegistrationNumber(
        `${registrationNumber}B`
      )
      const first = buildOverseasSiteMatchDecision({
        registrationNumber,
        orsId: '001'
      })
      const second = buildOverseasSiteMatchDecision({
        registrationNumber,
        orsId: '010'
      })
      const third = buildOverseasSiteMatchDecision({
        registrationNumber: laterRegistrationNumber,
        orsId: '002'
      })
      for (const decision of [second, third, first]) {
        await repository.record(decision)
      }
      const replacement = { ...second, counterpart: [] }
      await repository.record(replacement)

      const listed = await repository.list()

      /** @param {OverseasSiteMatchDecision} decision */
      const isOneOfThese = (decision) =>
        decision.registrationNumber.startsWith(registrationNumber)
      expect(listed.filter(isOneOfThese)).toEqual([first, replacement, third])
    })
  })
}
