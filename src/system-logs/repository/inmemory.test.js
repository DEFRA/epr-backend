import { describe, expect, it as base } from 'vitest'
import { createInMemorySystemLogsRepository } from './inmemory.js'
import { testSystemLogsRepositoryContract } from './port.contract.js'
import { invalidArg } from '#test/type-helpers.js'
import { createReplication } from '#common/helpers/lagging-store.js'
import { buildSystemLog } from './contract/test-data.js'

/** @import {SystemLogsRepository} from './port.js' */
/** @import { Replication } from '#common/helpers/lagging-store.js' */
/** @import {TestAPI} from 'vitest' */

const it =
  /** @type {TestAPI<{ replication: Replication, systemLogsRepository: () => SystemLogsRepository }>} */ (
    base.extend({
      // eslint-disable-next-line no-empty-pattern
      replication: async ({}, use) => {
        await use(createReplication())
      },
      systemLogsRepository: async ({ replication }, use) => {
        const factory = () =>
          createInMemorySystemLogsRepository(replication)(invalidArg(null))
        await use(factory)
      }
    })
  )

describe('In memory system logs repository', () => {
  it('should create repository instance', async ({ systemLogsRepository }) => {
    const repository = systemLogsRepository()
    expect(repository).toBeDefined()
  })

  describe('system logs repository contract', () => {
    testSystemLogsRepositoryContract(it)
  })

  describe('reads lag writes', () => {
    const userId = 'user-reading-its-own-write'

    it('does not find an inserted log straight away', async ({
      systemLogsRepository
    }) => {
      const repository = systemLogsRepository()

      await repository.insert(buildSystemLog({ userId, id: 1 }))

      const result = await repository.find({ userId, limit: 10 })
      expect(result.systemLogs).toEqual([])
    })

    it('does not find logs inserted together straight away', async ({
      systemLogsRepository
    }) => {
      const repository = systemLogsRepository()

      await repository.insertMany([
        buildSystemLog({ userId, id: 1 }),
        buildSystemLog({ userId, id: 2 })
      ])

      const result = await repository.find({ userId, limit: 10 })
      expect(result.systemLogs).toEqual([])
    })

    it('finds an inserted log once the write has settled', async ({
      systemLogsRepository,
      replication
    }) => {
      const repository = systemLogsRepository()

      await repository.insert(buildSystemLog({ userId, id: 1 }))
      await replication.settled()

      const result = await repository.find({ userId, limit: 10 })
      expect(result.systemLogs).toHaveLength(1)
    })
  })
})
