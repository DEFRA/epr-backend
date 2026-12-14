import { it as base, describe, expect } from 'vitest'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { buildOverseasSite } from './contract/test-data.js'
import { seedOverseasSites } from './contract/seed-overseas-sites.js'
import { createInMemoryOverseasSitesRepository } from './inmemory.plugin.js'
import { testOverseasSitesRepositoryContract } from './port.contract.js'

/** @import { OverseasSitesRepository } from './port.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

const it =
  /** @type {import('vitest').TestAPI<{ laggingStores: LaggingStores, overseasSitesRepository: OverseasSitesRepository }>} */ (
    base.extend({
      // eslint-disable-next-line no-empty-pattern
      laggingStores: async ({}, use) => {
        await use(createLaggingStores())
      },
      overseasSitesRepository: async ({ laggingStores }, use) => {
        const factory = createInMemoryOverseasSitesRepository([], laggingStores)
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
      overseasSitesRepository,
      laggingStores
    }) => {
      const created = await overseasSitesRepository.create(buildOverseasSite())
      await laggingStores.settled()

      expect(await overseasSitesRepository.findById(created.id)).toEqual(
        created
      )
    })

    it('still finds a removed site straight away', async ({
      overseasSitesRepository,
      laggingStores
    }) => {
      const [created] = await seedOverseasSites(
        overseasSitesRepository,
        laggingStores,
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
