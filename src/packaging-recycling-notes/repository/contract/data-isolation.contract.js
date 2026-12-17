import { describe, beforeEach, expect } from 'vitest'
import { buildDraftPrn } from './test-data.js'
import { seedPrns } from './seed-prns.js'

export const testDataIsolation = (it) => {
  describe('data isolation', () => {
    let repository
    /** @type {{ settled: () => Promise<void> }} */
    let laggingStores

    beforeEach(
      async (
        /** @type {{ prnRepository: import('../port.js').PackagingRecyclingNotesRepository, laggingStores: { settled: () => Promise<void> } }} */ {
          prnRepository,
          laggingStores: testLaggingStores
        }
      ) => {
        repository = prnRepository
        laggingStores = testLaggingStores
      }
    )

    it('returns cloned data from findById that cannot mutate storage', async () => {
      const [created] = await seedPrns(
        repository,
        laggingStores,
        buildDraftPrn()
      )

      const retrieved = await repository.findById(created.id)
      retrieved.accreditation.accreditationNumber = 'mutated'

      const retrievedAgain = await repository.findById(created.id)
      expect(retrievedAgain.accreditation.accreditationNumber).toBe(
        created.accreditation.accreditationNumber
      )
    })

    it('returns cloned data from create that cannot mutate storage', async () => {
      const created = await repository.create(buildDraftPrn())
      const originalAccreditationId = created.accreditation.id

      created.accreditation.id = 'mutated'
      await laggingStores.settled()

      const retrieved = await repository.findById(created.id)
      expect(retrieved.accreditation.id).toBe(originalAccreditationId)
    })
  })
}
