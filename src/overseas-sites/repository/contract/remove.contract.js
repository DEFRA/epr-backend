import { timePassesBetweenRequests } from '#common/helpers/lagging-store.js'
import { describe, beforeEach, expect } from 'vitest'
import { buildOverseasSite } from './test-data.js'

export const testRemoveBehaviour = (it) => {
  describe('remove', () => {
    let repository

    beforeEach(
      async (
        /** @type {{ overseasSitesRepository: import('../port.js').OverseasSitesRepository }} */ {
          overseasSitesRepository
        }
      ) => {
        repository = overseasSitesRepository
      }
    )

    it('returns null when removing non-existent site', async () => {
      const result = await repository.remove('000000000000000000000000')

      expect(result).toBeNull()
    })

    it('returns the removed site when removing existing site', async () => {
      const created = await repository.create(buildOverseasSite())

      const result = await repository.remove(created.id)

      expect(result).toMatchObject({
        id: created.id,
        name: created.name
      })
    })

    it('makes the site unfindable after removal', async () => {
      const created = await repository.create(buildOverseasSite())

      await repository.remove(created.id)
      await timePassesBetweenRequests()

      const found = await repository.findById(created.id)
      expect(found).toBeNull()
    })

    it('excludes removed sites from findAll', async () => {
      const site1 = await repository.create(buildOverseasSite({ name: 'Keep' }))
      const site2 = await repository.create(
        buildOverseasSite({ name: 'Remove' })
      )

      await repository.remove(site2.id)
      await timePassesBetweenRequests()

      const all = await repository.findAll()
      expect(all).toHaveLength(1)
      expect(all[0].id).toBe(site1.id)
    })
  })
}
