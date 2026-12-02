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
  describe('create and find', () => {
    it('finds a created decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = buildOverseasSiteMatchDecision({
        registrationNumber: uniqueRegistrationNumber()
      })

      const result = await repository.create(decision)

      expect(result).toEqual({ created: true })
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

    it('refuses a second decision for the same site, keeping the first', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const first = buildOverseasSiteMatchDecision({ registrationNumber })
      await repository.create(first)

      const result = await repository.create(
        buildOverseasSiteMatchDecision({
          registrationNumber,
          counterpart: [],
          reason: 'Second'
        })
      )

      expect(result).toEqual({ created: false })
      expect(await repository.find(first)).toEqual(first)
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
      await repository.create(one)
      await repository.create(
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
      await repository.create(decision)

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
      await repository.create(decision)

      const found = await repository.find(decision)
      found?.counterpart.pop()

      expect(await repository.find(decision)).toEqual(decision)
    })
  })

  describe('change', () => {
    const decidedBy = { id: 'user-2', email: 'second@example.com' }
    const decidedAt = new Date('2026-12-02T10:00:00.000Z')

    it('changes only what the change names, and who decided and when', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = buildOverseasSiteMatchDecision({
        registrationNumber: uniqueRegistrationNumber(),
        reason: 'Same name'
      })
      await repository.create(decision)
      const changed = { ...decision, counterpart: [], decidedBy, decidedAt }

      const result = await repository.change(decision, {
        counterpart: [],
        decidedBy,
        decidedAt
      })

      expect(result).toEqual(changed)
      expect(await repository.find(decision)).toEqual(changed)
    })

    it('changes the counterpart and clears the reason', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = buildOverseasSiteMatchDecision({
        registrationNumber: uniqueRegistrationNumber(),
        reason: 'Same name'
      })
      await repository.create(decision)
      const counterpart = [{ year: 2028, siteId: 2 }]

      await repository.change(decision, {
        counterpart,
        reason: '',
        decidedBy,
        decidedAt
      })

      expect(await repository.find(decision)).toEqual({
        ...decision,
        counterpart,
        reason: '',
        decidedBy,
        decidedAt
      })
    })

    it('hands back a copy that changing does not change the store', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const decision = buildOverseasSiteMatchDecision({
        registrationNumber: uniqueRegistrationNumber()
      })
      await repository.create(decision)

      const changed = await repository.change(decision, {
        reason: 'Checked',
        decidedBy,
        decidedAt
      })
      changed?.counterpart.pop()

      expect((await repository.find(decision))?.counterpart).toEqual(
        decision.counterpart
      )
    })

    it('changes nothing for a site with no decision', async ({
      overseasSiteMatchDecisionsRepository
    }) => {
      const repository = overseasSiteMatchDecisionsRepository()
      const key = {
        organisationNumber: toOrganisationNumber('500001'),
        registrationNumber: uniqueRegistrationNumber(),
        orsId: '001'
      }

      expect(
        await repository.change(key, { reason: 'x', decidedBy, decidedAt })
      ).toBeNull()
      expect(await repository.find(key)).toBeNull()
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
      await repository.create(decision)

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
        await repository.create(decision)
      }
      const changed = await repository.change(second, {
        counterpart: [],
        decidedBy: second.decidedBy,
        decidedAt: second.decidedAt
      })

      const listed = await repository.list()

      /** @param {OverseasSiteMatchDecision} decision */
      const isOneOfThese = (decision) =>
        decision.registrationNumber.startsWith(registrationNumber)
      expect(listed.filter(isOneOfThese)).toEqual([first, changed, third])
    })
  })
}
