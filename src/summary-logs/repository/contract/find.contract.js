import { describe, beforeEach, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  SUMMARY_LOG_STATUS,
  transitionStatus
} from '#domain/summary-logs/status.js'
import { summaryLogFactory } from './test-data.js'
import { seedSummaryLog } from './test-helpers.js'

export const testFindBehaviour = (it) => {
  describe('find', () => {
    let repository

    beforeEach(
      async (
        /** @type {{ summaryLogsRepository: import('../port.js').SummaryLogsRepository }} */ {
          summaryLogsRepository
        }
      ) => {
        repository = summaryLogsRepository
      }
    )

    describe('findById', () => {
      it('returns null when ID not found', async () => {
        const id = `contract-nonexistent-${randomUUID()}`
        const result = await repository.findById(id)

        expect(result).toBeNull()
      })

      it('retrieves a log by ID after insert', async () => {
        const id = `contract-summary-${randomUUID()}`
        const fileId = `contract-file-${randomUUID()}`

        await seedSummaryLog(
          repository,
          id,
          summaryLogFactory.validating({
            organisationNumber: 'org-holding-file',
            file: { id: fileId }
          })
        )

        const result = await repository.findById(id)

        expect(result).toBeTruthy()
        expect(result.version).toBe(1)
        expect(result.summaryLog.file.id).toBe(fileId)
        expect(result.summaryLog.file.name).toBe('test.xlsx')
        expect(result.summaryLog.file.status).toBe('complete')
      })

      it('does not return logs with different IDs', async () => {
        const idA = `contract-summary-a-${randomUUID()}`
        const idB = `contract-summary-b-${randomUUID()}`

        await seedSummaryLog(
          repository,
          idA,
          summaryLogFactory.validating({
            organisationNumber: 'org-1'
          })
        )
        await seedSummaryLog(
          repository,
          idB,
          summaryLogFactory.validating({
            organisationNumber: 'org-2'
          })
        )

        const result = await repository.findById(idA)

        expect(result.summaryLog.organisationNumber).toBe('org-1')
      })

      it('reads a log it has just inserted at the version the insert returns', async () => {
        const id = `contract-summary-${randomUUID()}`

        const written = await repository.insert(
          id,
          summaryLogFactory.validating({ organisationNumber: 'org-inserted' })
        )
        const result = await repository.findById(id, written)

        expect(result.version).toBe(written)
        expect(result.summaryLog.organisationNumber).toBe('org-inserted')
      })

      it('reads a log it has just updated at the version the update returns', async () => {
        const id = `contract-summary-${randomUUID()}`
        const summaryLog = summaryLogFactory.validating()
        await seedSummaryLog(repository, id, summaryLog)

        const written = await repository.update(
          id,
          1,
          transitionStatus(summaryLog, SUMMARY_LOG_STATUS.VALIDATED)
        )
        const result = await repository.findById(id, written)

        expect(result.version).toBe(written)
        expect(result.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
      })

      it('throws a consistency timeout when the minimum version never arrives', async () => {
        const id = `contract-summary-${randomUUID()}`
        await seedSummaryLog(repository, id, summaryLogFactory.validating())

        await expect(repository.findById(id, 999)).rejects.toMatchObject({
          isBoom: true,
          output: { statusCode: 500 },
          message: 'Consistency timeout waiting for minimum version'
        })
      })

      it('throws a consistency timeout when a log read at a minimum version never appears', async () => {
        const id = `contract-nonexistent-${randomUUID()}`

        await expect(repository.findById(id, 1)).rejects.toMatchObject({
          isBoom: true,
          output: { statusCode: 500 },
          message: 'Consistency timeout waiting for minimum version'
        })
      })
    })

    describe('findByFileId', () => {
      it('returns null when no log holds the file', async () => {
        const result = await repository.findByFileId(
          `contract-nonexistent-file-${randomUUID()}`
        )

        expect(result).toBeNull()
      })

      it('retrieves the log holding the file, not a log with that id', async () => {
        const id = `contract-summary-${randomUUID()}`
        const fileId = `contract-file-${randomUUID()}`

        await seedSummaryLog(
          repository,
          id,
          summaryLogFactory.validating({
            organisationNumber: 'org-holding-file',
            file: { id: fileId }
          })
        )
        await seedSummaryLog(
          repository,
          fileId,
          summaryLogFactory.validating({ organisationNumber: 'org-other' })
        )

        const result = await repository.findByFileId(fileId)

        expect(result.version).toBe(1)
        expect(result.summaryLog.file.id).toBe(fileId)
        expect(result.summaryLog.organisationNumber).toBe('org-holding-file')
      })

      it('rejects null file id', async () => {
        await expect(repository.findByFileId(null)).rejects.toThrow(/id/)
      })

      it('rejects empty string file id', async () => {
        await expect(repository.findByFileId('')).rejects.toThrow(/id/)
      })
    })

    describe('findById validation', () => {
      it('rejects null id', async () => {
        await expect(repository.findById(null)).rejects.toThrow(/id/)
      })

      it('rejects undefined id', async () => {
        await expect(repository.findById(undefined)).rejects.toThrow(/id/)
      })

      it('rejects empty string id', async () => {
        await expect(repository.findById('')).rejects.toThrow(/id/)
      })

      it('rejects number id', async () => {
        const invalidNumberId = 123
        await expect(repository.findById(invalidNumberId)).rejects.toThrow(/id/)
      })

      it('rejects object id', async () => {
        await expect(repository.findById({})).rejects.toThrow(/id/)
      })
    })
  })
}
