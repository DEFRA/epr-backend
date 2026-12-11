import { describe, expect, it as base } from 'vitest'
import { createInMemoryReportsRepository } from './inmemory.js'
import { testReportsRepositoryContract } from './port.contract.js'
import { buildCreateReportParams } from './contract/test-data.js'
import { settled } from '#common/helpers/lagging-store.js'

/** @import { ReportsRepositoryFactory } from './port.js' */

const it = /** @type {import('vitest').TestAPI<{
  reportsRepository: ReportsRepositoryFactory
}>} */ (
  base.extend({
    // eslint-disable-next-line no-empty-pattern
    reportsRepository: async ({}, use) => {
      await use(createInMemoryReportsRepository())
    }
  })
)

describe('In-memory reports repository', () => {
  it('creates a repository', ({ reportsRepository }) => {
    expect(reportsRepository).toBeDefined()
  })

  describe('reports repository contract', () => {
    testReportsRepositoryContract(it)
  })

  describe('reads lag writes', () => {
    it('does not find a created report straight away', async ({
      reportsRepository
    }) => {
      const repository = reportsRepository()

      const { id } = await repository.createReport(buildCreateReportParams())

      await expect(repository.findReportById(id)).rejects.toMatchObject({
        output: { statusCode: 404 }
      })
    })

    it('finds a created report once the write has settled', async ({
      reportsRepository
    }) => {
      const repository = reportsRepository()

      const { id } = await repository.createReport(buildCreateReportParams())
      await settled()

      await expect(repository.findReportById(id)).resolves.toMatchObject({
        id
      })
    })

    it('serves the previous version straight after an update', async ({
      reportsRepository
    }) => {
      const repository = reportsRepository()
      const created = await repository.createReport(buildCreateReportParams())
      await settled()

      await repository.updateReport({
        reportId: created.id,
        version: created.version,
        fields: { supportingInformation: 'Added after creation' }
      })

      await expect(
        repository.findReportById(created.id)
      ).resolves.toMatchObject({ version: created.version })
    })

    it('refuses a second active report for a period the lagging reads cannot see yet', async ({
      reportsRepository
    }) => {
      const repository = reportsRepository()
      await repository.createReport(buildCreateReportParams())

      await expect(
        repository.createReport(buildCreateReportParams())
      ).rejects.toMatchObject({ output: { statusCode: 409 } })
    })
  })
})
