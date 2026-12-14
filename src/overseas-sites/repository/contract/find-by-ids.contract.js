import { seedOverseasSites } from './seed-overseas-sites.js'
import { describe, beforeEach, expect } from 'vitest'
import { buildOverseasSite } from './test-data.js'

export const testFindByIdsBehaviour = (it) => {
  describe('findByIds', () => {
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

    it('returns empty array when no ids provided', async () => {
      const result = await repository.findByIds([])

      expect(result).toStrictEqual([])
    })

    it('returns matching sites for given ids', async () => {
      const [siteA, siteB] = await seedOverseasSites(
        repository,
        laggingStores,
        buildOverseasSite({ name: 'Site A' }),
        buildOverseasSite({ name: 'Site B' }),
        buildOverseasSite({ name: 'Site C' })
      )

      const result = await repository.findByIds([siteA.id, siteB.id])

      expect(result).toHaveLength(2)
      const names = result.map((s) => s.name)
      expect(names).toContain('Site A')
      expect(names).toContain('Site B')
    })

    it('skips ids that do not exist', async () => {
      const [site] = await seedOverseasSites(
        repository,
        laggingStores,
        buildOverseasSite({ name: 'Only One' })
      )

      const result = await repository.findByIds([
        site.id,
        '000000000000000000000000'
      ])

      expect(result).toHaveLength(1)
      expect(result[0].name).toBe('Only One')
    })

    it('returns empty array when none of the ids exist', async () => {
      const result = await repository.findByIds([
        '000000000000000000000000',
        '000000000000000000000001'
      ])

      expect(result).toStrictEqual([])
    })

    it('treats a malformed id as a miss', async () => {
      const [site] = await seedOverseasSites(
        repository,
        laggingStores,
        buildOverseasSite({ name: 'Only One' })
      )

      const result = await repository.findByIds([site.id, 'not-a-valid-id'])

      expect(result).toHaveLength(1)
      expect(result[0].name).toBe('Only One')
    })

    it('returns empty array when every id is malformed', async () => {
      const result = await repository.findByIds([
        '',
        'not-a-valid-id',
        '123456789012'
      ])

      expect(result).toStrictEqual([])
    })
  })
}
