import { randomUUID } from 'crypto'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { buildOverseasSiteInvestigationFlag } from './contract/test-data.js'

/** @import { OverseasSiteInvestigationFlag, OverseasSiteInvestigationFlagsRepository } from './port.js' */
/** @import { RegistrationNumber } from '#domain/organisations/numbers.js' */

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
 * A made-up flag for a site no other test uses.
 *
 * @param {Partial<OverseasSiteInvestigationFlag>} [overrides]
 */
const uniqueFlag = (overrides = {}) =>
  buildOverseasSiteInvestigationFlag({
    registrationNumber: uniqueRegistrationNumber(),
    ...overrides
  })

/**
 * The listed flags on registrations whose numbers start with the prefix.
 *
 * @param {OverseasSiteInvestigationFlagsRepository} repository
 * @param {RegistrationNumber} prefix
 */
const listedUnder = async (repository, prefix) =>
  (await repository.list()).filter((flag) =>
    flag.registrationNumber.startsWith(prefix)
  )

/**
 * @param {import('vitest').TestAPI<{ overseasSiteInvestigationFlagsRepository: () => OverseasSiteInvestigationFlagsRepository }>} it
 */
export const testOverseasSiteInvestigationFlagsRepositoryContract = (it) => {
  describe('create', () => {
    it('lists a created flag', async ({
      overseasSiteInvestigationFlagsRepository
    }) => {
      const repository = overseasSiteInvestigationFlagsRepository()
      const flag = uniqueFlag()

      const result = await repository.create(flag)

      expect(result).toEqual({ outcome: 'created' })
      expect(await listedUnder(repository, flag.registrationNumber)).toEqual([
        flag
      ])
    })

    it('refuses a second flag for the same site, keeping the first', async ({
      overseasSiteInvestigationFlagsRepository
    }) => {
      const repository = overseasSiteInvestigationFlagsRepository()
      const first = uniqueFlag()
      await repository.create(first)

      const result = await repository.create({ ...first, note: 'Second' })

      expect(result).toEqual({ outcome: 'flag-exists' })
      expect(await listedUnder(repository, first.registrationNumber)).toEqual([
        first
      ])
    })

    it('flags the same ORS ID under another organisation or registration apart', async ({
      overseasSiteInvestigationFlagsRepository
    }) => {
      const repository = overseasSiteInvestigationFlagsRepository()
      const flag = uniqueFlag()
      await repository.create(flag)

      const results = await Promise.all([
        repository.create({
          ...flag,
          organisationNumber: toOrganisationNumber('500002')
        }),
        repository.create({
          ...flag,
          registrationNumber: toRegistrationNumber(
            `${flag.registrationNumber}B`
          )
        })
      ])

      expect(results).toEqual(Array(2).fill({ outcome: 'created' }))
    })

    it('hands back a copy that changing does not change the store', async ({
      overseasSiteInvestigationFlagsRepository
    }) => {
      const repository = overseasSiteInvestigationFlagsRepository()
      const flag = uniqueFlag()
      await repository.create(flag)

      const [listed] = await listedUnder(repository, flag.registrationNumber)
      listed.flaggedBy.email = 'changed@example.com'

      expect(await listedUnder(repository, flag.registrationNumber)).toEqual([
        flag
      ])
    })
  })

  describe('remove', () => {
    it('removes a flag, leaving the other sites in the registration flagged', async ({
      overseasSiteInvestigationFlagsRepository
    }) => {
      const repository = overseasSiteInvestigationFlagsRepository()
      const flag = uniqueFlag({ orsId: '001' })
      const other = { ...flag, orsId: '002' }
      await repository.create(flag)
      await repository.create(other)

      const result = await repository.remove(flag)

      expect(result).toEqual({ removed: true })
      expect(await listedUnder(repository, flag.registrationNumber)).toEqual([
        other
      ])
    })

    it('says nothing was removed for a site with no flag', async ({
      overseasSiteInvestigationFlagsRepository
    }) => {
      const repository = overseasSiteInvestigationFlagsRepository()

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
    it('lists each flag once, by registration number and then by ORS ID', async ({
      overseasSiteInvestigationFlagsRepository
    }) => {
      const repository = overseasSiteInvestigationFlagsRepository()
      const registrationNumber = uniqueRegistrationNumber()
      const first = uniqueFlag({ registrationNumber, orsId: '001' })
      const second = uniqueFlag({ registrationNumber, orsId: '010' })
      const third = uniqueFlag({
        registrationNumber: toRegistrationNumber(`${registrationNumber}B`),
        orsId: '002'
      })
      for (const flag of [second, third, first]) {
        await repository.create(flag)
      }

      expect(await listedUnder(repository, registrationNumber)).toEqual([
        first,
        second,
        third
      ])
    })
  })
}
