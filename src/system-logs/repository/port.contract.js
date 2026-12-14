import { describe, expect } from 'vitest'
import { randomUUID } from 'crypto'

import { buildSystemLog } from './contract/test-data.js'
import { seedSystemLogs } from './contract/seed-system-logs.js'

/** @import {SystemLog, SystemLogsRepository} from './port.js' */

const DEFAULT_LIMIT = 100

/**
 * @param {string} userId
 * @param {number} count
 */
const buildSystemLogsFor = (userId, count) =>
  Array.from({ length: count }, (_, index) =>
    buildSystemLog({ userId, id: index + 1 })
  )

export const testSystemLogsRepositoryContract = (it) => {
  describe('find', () => {
    describe('filtering', () => {
      it('returns logs matching the provided userId', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          buildSystemLog({ userId, id: 1 }),
          buildSystemLog({ userId: randomUUID(), id: 2 })
        )

        const result = await repository.find({ userId, limit: DEFAULT_LIMIT })

        expect(result.systemLogs).toHaveLength(1)
        expect(result.systemLogs[0].createdBy.id).toBe(userId)
      })

      it('returns logs matching the provided sub-category', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const subCategory = `Reconciliation-${randomUUID()}`

        await seedSystemLogs(
          repository,
          laggingStores,
          buildSystemLog({ subCategory, id: 1 }),
          buildSystemLog({
            subCategory: `Organisations-${randomUUID()}`,
            id: 2
          })
        )

        const result = await repository.find({
          subCategory,
          limit: DEFAULT_LIMIT
        })

        expect(result.systemLogs).toHaveLength(1)
        expect(result.systemLogs[0].event.subCategory).toBe(subCategory)
      })

      it('returns logs matching the provided organisation ID', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const organisationId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          buildSystemLog({ organisationId, id: 1 }),
          buildSystemLog({ organisationId: randomUUID(), id: 2 })
        )

        const result = await repository.find({
          organisationId,
          limit: DEFAULT_LIMIT
        })

        expect(result.systemLogs).toHaveLength(1)
        expect(result.systemLogs[0].context.organisationId).toBe(organisationId)
      })

      it('returns logs matching the provided organisation number', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const organisationNumber = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          buildSystemLog({ organisationNumber, id: 1 }),
          buildSystemLog({ organisationNumber: randomUUID(), id: 2 })
        )

        const result = await repository.find({
          organisationNumber,
          limit: DEFAULT_LIMIT
        })

        expect(result.systemLogs.map((log) => log.context.id)).toEqual([1])
      })

      it('returns logs recording either the organisation id or number', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const organisationId = randomUUID()
        const organisationNumber = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          buildSystemLog({ organisationId, id: 1 }),
          buildSystemLog({ organisationNumber, id: 2 }),
          buildSystemLog({
            organisationId: randomUUID(),
            organisationNumber: randomUUID(),
            id: 3
          })
        )

        const result = await repository.find({
          organisationId,
          organisationNumber,
          limit: DEFAULT_LIMIT
        })

        expect(result.systemLogs.map((log) => log.context.id)).toEqual([2, 1])
      })

      it('returns logs matching combined filters', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const organisationId = randomUUID()
        const userId = randomUUID()
        const subCategory = `Reconciliation-${randomUUID()}`

        await seedSystemLogs(
          repository,
          laggingStores,
          buildSystemLog({ organisationId, userId, subCategory, id: 1 }),
          buildSystemLog({
            organisationId,
            userId: randomUUID(),
            subCategory,
            id: 2
          }),
          buildSystemLog({
            organisationId,
            userId,
            subCategory: `Organisations-${randomUUID()}`,
            id: 3
          })
        )

        const result = await repository.find({
          organisationId,
          userId,
          subCategory,
          limit: DEFAULT_LIMIT
        })

        expect(result.systemLogs).toHaveLength(1)
        expect(result.systemLogs[0].context.id).toBe(1)
      })

      it('returns an empty result when no logs match', async ({
        systemLogsRepository
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const result = await repository.find({
          userId: randomUUID(),
          limit: DEFAULT_LIMIT
        })

        expect(result.systemLogs).toEqual([])
        expect(result.hasNext).toBe(false)
        expect(result.hasPrev).toBe(false)
        expect(result.nextCursor).toBeNull()
        expect(result.prevCursor).toBeNull()
      })
    })

    describe('ordering', () => {
      it('returns logs newest first', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          buildSystemLog({
            userId,
            createdAt: new Date('2025-01-01'),
            id: 'older'
          }),
          buildSystemLog({
            userId,
            createdAt: new Date('2025-01-02'),
            id: 'newer'
          })
        )

        const result = await repository.find({ userId, limit: DEFAULT_LIMIT })

        expect(result.systemLogs[0].context.id).toBe('newer')
        expect(result.systemLogs[1].context.id).toBe('older')
      })
    })

    describe('forward pagination', () => {
      it('respects the limit parameter', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 3)
        )

        const result = await repository.find({ userId, limit: 2 })

        expect(result.systemLogs).toHaveLength(2)
      })

      it('returns hasNext true with a nextCursor when more items exist', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 3)
        )

        const result = await repository.find({ userId, limit: 2 })

        expect(result.hasNext).toBe(true)
        expect(result.nextCursor).not.toBeNull()
      })

      it('returns hasNext false when all items fit within the limit', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          buildSystemLog({ userId, id: 1 }),
          buildSystemLog({ userId, id: 2 })
        )

        const result = await repository.find({ userId, limit: 10 })

        expect(result.systemLogs).toHaveLength(2)
        expect(result.hasNext).toBe(false)
        expect(result.nextCursor).toBeNull()
      })

      it('reports hasPrev false on the first page', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 3)
        )

        const result = await repository.find({ userId, limit: 2 })

        expect(result.hasPrev).toBe(false)
        expect(result.prevCursor).toBeNull()
      })

      it('returns the next page and reports hasPrev true when given a cursor', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 3)
        )

        const page1 = await repository.find({ userId, limit: 1 })
        const page2 = await repository.find({
          userId,
          limit: 1,
          cursor: page1.nextCursor,
          direction: 'next'
        })

        expect(page2.systemLogs).toHaveLength(1)
        expect(page2.systemLogs[0].context.id).not.toBe(
          page1.systemLogs[0].context.id
        )
        expect(page2.hasPrev).toBe(true)
        expect(page2.prevCursor).not.toBeNull()
      })

      it('paginates forward through all results without duplicates', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 5),
          buildSystemLog({ userId: randomUUID(), id: 99 })
        )

        const seen = []
        let cursor
        let hasNext = true

        while (hasNext) {
          const page = await repository.find({
            userId,
            limit: 2,
            cursor,
            direction: 'next'
          })
          seen.push(...page.systemLogs.map((log) => log.context.id))
          cursor = page.nextCursor
          hasNext = page.hasNext
        }

        expect(seen).toHaveLength(5)
        expect(new Set(seen).size).toBe(5)
        expect(seen).not.toContain(99)
      })
    })

    describe('backward pagination', () => {
      it('direction=prev returns the page immediately newer than the cursor', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 5)
        )

        const page1 = await repository.find({ userId, limit: 2 })
        const page2 = await repository.find({
          userId,
          limit: 2,
          cursor: page1.nextCursor,
          direction: 'next'
        })
        const backToPage1 = await repository.find({
          userId,
          limit: 2,
          cursor: page2.prevCursor,
          direction: 'prev'
        })

        expect(backToPage1.systemLogs.map((log) => log.context.id)).toEqual(
          page1.systemLogs.map((log) => log.context.id)
        )
      })

      it('direction=prev always reports hasNext true', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 3)
        )

        const page1 = await repository.find({ userId, limit: 1 })
        const page2 = await repository.find({
          userId,
          limit: 1,
          cursor: page1.nextCursor,
          direction: 'next'
        })
        const back = await repository.find({
          userId,
          limit: 1,
          cursor: page2.prevCursor,
          direction: 'prev'
        })

        expect(back.hasNext).toBe(true)
      })

      it('direction=prev reports hasPrev false when no older page exists', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 4)
        )

        const page1 = await repository.find({ userId, limit: 2 })
        const page2 = await repository.find({
          userId,
          limit: 2,
          cursor: page1.nextCursor,
          direction: 'next'
        })
        const backToPage1 = await repository.find({
          userId,
          limit: 2,
          cursor: page2.prevCursor,
          direction: 'prev'
        })

        expect(backToPage1.hasPrev).toBe(false)
      })

      it('direction=prev returns the page nearest the cursor when more newer rows exist', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 6)
        )

        const page1 = await repository.find({ userId, limit: 2 })
        const page2 = await repository.find({
          userId,
          limit: 2,
          cursor: page1.nextCursor,
          direction: 'next'
        })
        const page3 = await repository.find({
          userId,
          limit: 2,
          cursor: page2.nextCursor,
          direction: 'next'
        })
        const backToPage2 = await repository.find({
          userId,
          limit: 2,
          cursor: page3.prevCursor,
          direction: 'prev'
        })

        expect(backToPage2.systemLogs.map((log) => log.context.id)).toEqual(
          page2.systemLogs.map((log) => log.context.id)
        )
        expect(backToPage2.hasPrev).toBe(true)
        expect(backToPage2.hasNext).toBe(true)
      })

      it('direction=prev returns an empty result with hasNext false when nothing is newer', async ({
        systemLogsRepository,
        laggingStores
      }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()

        const userId = randomUUID()

        await seedSystemLogs(
          repository,
          laggingStores,
          ...buildSystemLogsFor(userId, 3)
        )

        const newestPage = await repository.find({ userId, limit: 1 })
        const result = await repository.find({
          userId,
          limit: 10,
          cursor: newestPage.nextCursor,
          direction: 'prev'
        })

        expect(result.systemLogs).toEqual([])
        expect(result.hasNext).toBe(false)
        expect(result.hasPrev).toBe(false)
        expect(result.nextCursor).toBeNull()
        expect(result.prevCursor).toBeNull()
      })
    })
  })

  describe('findSummaryLogSubmitActors', () => {
    it('returns the submitter and summary-log id for each requested document', async ({
      systemLogsRepository,
      laggingStores
    }) => {
      /** @type {SystemLogsRepository} */
      const repository = systemLogsRepository()

      await seedSystemLogs(
        repository,
        laggingStores,
        buildSystemLog({
          userId: 'user-1',
          email: 'alice@example.com',
          subCategory: 'summary-log',
          action: 'submit',
          summaryLogId: 'doc-1'
        })
      )

      const actors = await repository.findSummaryLogSubmitActors(['doc-1'])

      expect(actors).toEqual([
        {
          summaryLogId: 'doc-1',
          createdBy: {
            id: 'user-1',
            email: 'alice@example.com',
            scope: [],
            role: null
          }
        }
      ])
    })

    it('excludes other actions and other sub-categories', async ({
      systemLogsRepository,
      laggingStores
    }) => {
      /** @type {SystemLogsRepository} */
      const repository = systemLogsRepository()

      await seedSystemLogs(
        repository,
        laggingStores,
        buildSystemLog({
          subCategory: 'summary-log',
          action: 'upload',
          summaryLogId: 'doc-upload'
        }),
        buildSystemLog({
          subCategory: 'summary-log',
          action: 'download',
          summaryLogId: 'doc-download'
        }),
        buildSystemLog({
          subCategory: 'organisations',
          action: 'submit',
          summaryLogId: 'doc-other-sub'
        }),
        buildSystemLog({
          subCategory: 'summary-log',
          action: 'submit',
          summaryLogId: 'doc-keep'
        })
      )

      const actors = await repository.findSummaryLogSubmitActors([
        'doc-upload',
        'doc-download',
        'doc-other-sub',
        'doc-keep'
      ])

      expect(actors.map((actor) => actor.summaryLogId)).toEqual(['doc-keep'])
    })

    it('excludes submit logs for documents that were not requested', async ({
      systemLogsRepository,
      laggingStores
    }) => {
      /** @type {SystemLogsRepository} */
      const repository = systemLogsRepository()

      await seedSystemLogs(
        repository,
        laggingStores,
        buildSystemLog({
          subCategory: 'summary-log',
          action: 'submit',
          summaryLogId: 'mine'
        }),
        buildSystemLog({
          subCategory: 'summary-log',
          action: 'submit',
          summaryLogId: 'theirs'
        })
      )

      const actors = await repository.findSummaryLogSubmitActors(['mine'])

      expect(actors.map((actor) => actor.summaryLogId)).toEqual(['mine'])
    })

    it('returns an empty array when no requested document has a submit log', async ({
      systemLogsRepository
    }) => {
      /** @type {SystemLogsRepository} */
      const repository = systemLogsRepository()

      const actors = await repository.findSummaryLogSubmitActors([randomUUID()])

      expect(actors).toEqual([])
    })

    it('returns an empty array for an empty list of document ids', async ({
      systemLogsRepository,
      laggingStores
    }) => {
      /** @type {SystemLogsRepository} */
      const repository = systemLogsRepository()

      await seedSystemLogs(
        repository,
        laggingStores,
        buildSystemLog({
          subCategory: 'summary-log',
          action: 'submit',
          summaryLogId: 'doc-1'
        })
      )

      const actors = await repository.findSummaryLogSubmitActors([])

      expect(actors).toEqual([])
    })

    it('returns the most recent submit first when a document is submitted more than once', async ({
      systemLogsRepository,
      laggingStores
    }) => {
      /** @type {SystemLogsRepository} */
      const repository = systemLogsRepository()

      await seedSystemLogs(
        repository,
        laggingStores,
        buildSystemLog({
          userId: 'first-user',
          subCategory: 'summary-log',
          action: 'submit',
          summaryLogId: 'doc-1'
        }),
        buildSystemLog({
          userId: 'latest-user',
          subCategory: 'summary-log',
          action: 'submit',
          summaryLogId: 'doc-1'
        })
      )

      const actors = await repository.findSummaryLogSubmitActors(['doc-1'])

      expect(actors[0].createdBy.id).toBe('latest-user')
    })
  })

  describe('insertMany', () => {
    it('inserts all provided system logs', async ({
      systemLogsRepository,
      laggingStores
    }) => {
      /** @type {SystemLogsRepository} */
      const repository = systemLogsRepository()

      const userId = randomUUID()

      await repository.insertMany([
        buildSystemLog({ userId, id: 1 }),
        buildSystemLog({ userId, id: 2 })
      ])
      await laggingStores.settled()

      const result = await repository.find({ userId, limit: DEFAULT_LIMIT })

      expect(result.systemLogs).toHaveLength(2)
    })

    it('does nothing when called with an empty array', async ({
      systemLogsRepository
    }) => {
      /** @type {SystemLogsRepository} */
      const repository = systemLogsRepository()

      await expect(repository.insertMany([])).resolves.toBeUndefined()
    })
  })

  describe('a context field left undefined', () => {
    /**
     * @param {string} userId
     * @returns {SystemLog}
     */
    const withUndefinedNumber = (userId) => {
      const log = buildSystemLog({ userId })
      return {
        ...log,
        context: { ...log.context, accreditationNumber: undefined }
      }
    }

    /** @type {Array<[string, (repository: SystemLogsRepository, log: SystemLog) => Promise<void>]>} */
    const writes = [
      ['insert', (repository, log) => repository.insert(log)],
      ['insertMany', (repository, log) => repository.insertMany([log])]
    ]

    it.for(writes)(
      'is not recorded as null by %s',
      async ([, write], { systemLogsRepository, laggingStores }) => {
        /** @type {SystemLogsRepository} */
        const repository = systemLogsRepository()
        const userId = randomUUID()

        await write(repository, withUndefinedNumber(userId))
        await laggingStores.settled()

        const { systemLogs } = await repository.find({
          userId,
          limit: DEFAULT_LIMIT
        })
        expect(systemLogs[0].context.accreditationNumber).toBeUndefined()
      }
    )
  })
}
