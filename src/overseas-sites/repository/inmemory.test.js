import { it as base, describe, expect } from 'vitest'
import { settled } from '#common/helpers/lagging-store.js'
import { buildOverseasSite } from './contract/test-data.js'
import { seedOverseasSites } from './contract/seed-overseas-sites.js'
import { createInMemoryOverseasSitesRepository } from './inmemory.plugin.js'
import { testOverseasSitesRepositoryContract } from './port.contract.js'

/** @import { OverseasSitesRepository } from './port.js' */

const it =
  /** @type {import('vitest').TestAPI<{ overseasSitesRepository: OverseasSitesRepository }>} */ (
    base.extend({
      // eslint-disable-next-line no-empty-pattern
      overseasSitesRepository: async ({}, use) => {
        const factory = createInMemoryOverseasSitesRepository([])
        const repository = factory()
        await use(repository)
      }
    })
  )

describe('In-memory overseas sites repository', () => {
  testOverseasSitesRepositoryContract(it)

  describe('reads lag writes', () => {
    it('does not find a created site straight away', async ({
      overseasSitesRepository
    }) => {
      const created = await overseasSitesRepository.create(buildOverseasSite())

      expect(await overseasSitesRepository.findById(created.id)).toBeNull()
    })

    it('finds a created site once the write has settled', async ({
      overseasSitesRepository
    }) => {
      const created = await overseasSitesRepository.create(buildOverseasSite())
      await settled()

      expect(await overseasSitesRepository.findById(created.id)).toEqual(
        created
      )
    })

    it('still finds a removed site straight away', async ({
      overseasSitesRepository
    }) => {
      const [created] = await seedOverseasSites(
        overseasSitesRepository,
        buildOverseasSite()
      )

      await overseasSitesRepository.remove(created.id)

      expect(await overseasSitesRepository.findById(created.id)).toEqual(
        created
      )
    })

    it('removes a site the lagging reads cannot see yet', async ({
      overseasSitesRepository
    }) => {
      const created = await overseasSitesRepository.create(buildOverseasSite())

      expect(await overseasSitesRepository.remove(created.id)).toEqual(created)
    })
  })
})
