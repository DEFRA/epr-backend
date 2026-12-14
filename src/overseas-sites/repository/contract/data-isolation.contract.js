import { seedOverseasSites } from './seed-overseas-sites.js'
import { describe, beforeEach, expect } from 'vitest'
import { buildOverseasSite } from './test-data.js'

export const testDataIsolation = (it) => {
  describe('data isolation', () => {
    let repository
    /** @type {{ settled: () => Promise<void> }} */
    let laggingStores

    beforeEach(
      async (
        /** @type {{ overseasSitesRepository: import('../port.js').OverseasSitesRepository, laggingStores: { settled: () => Promise<void> } }} */ {
          overseasSitesRepository,
          laggingStores: testLaggingStores
        }
      ) => {
        repository = overseasSitesRepository
        laggingStores = testLaggingStores
      }
    )

    it('returns cloned data from findById that cannot mutate storage', async () => {
      const [created] = await seedOverseasSites(
        repository,
        laggingStores,
        buildOverseasSite()
      )

      const retrieved = await repository.findById(created.id)
      retrieved.address.line1 = 'mutated'

      const retrievedAgain = await repository.findById(created.id)
      expect(retrievedAgain.address.line1).toBe(created.address.line1)
    })

    it('returns cloned data from create that cannot mutate storage', async () => {
      const created = await repository.create(buildOverseasSite())
      const originalLine1 = created.address.line1

      created.address.line1 = 'mutated'
      await laggingStores.settled()

      const retrieved = await repository.findById(created.id)
      expect(retrieved.address.line1).toBe(originalLine1)
    })
  })
}
