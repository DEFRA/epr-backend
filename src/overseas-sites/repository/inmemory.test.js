import { it as base, describe, expect } from 'vitest'
import { createReplication } from '#common/helpers/lagging-store.js'
import { buildOverseasSite } from './contract/test-data.js'
import { seedOverseasSites } from './contract/seed-overseas-sites.js'
import { createInMemoryOverseasSitesRepository } from './inmemory.plugin.js'
import { testOverseasSitesRepositoryContract } from './port.contract.js'

/** @import { OverseasSitesRepository } from './port.js' */
/** @import { Replication } from '#common/helpers/lagging-store.js' */

const it =
  /** @type {import('vitest').TestAPI<{ replication: Replication, overseasSitesRepository: OverseasSitesRepository }>} */ (
    base.extend({
      // eslint-disable-next-line no-empty-pattern
      replication: async ({}, use) => {
        await use(createReplication())
      },
      overseasSitesRepository: async ({ replication }, use) => {
        const factory = createInMemoryOverseasSitesRepository([], replication)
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
      replication
    }) => {
      const created = await overseasSitesRepository.create(buildOverseasSite())
      await replication.settled()

      expect(await overseasSitesRepository.findById(created.id)).toEqual(
        created
      )
    })

    it('still finds a removed site straight away', async ({
      overseasSitesRepository,
      replication
    }) => {
      const [created] = await seedOverseasSites(
        overseasSitesRepository,
        replication,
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
