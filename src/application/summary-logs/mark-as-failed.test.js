import { randomUUID } from 'node:crypto'
import { vi, describe, it, expect } from 'vitest'

import {
  markAsSubmissionFailed,
  markAsValidationFailed
} from './mark-as-failed.js'
import { SUMMARY_LOG_STATUS } from '#domain/summary-logs/status.js'
import { createMockLogger } from '#test/mock-logger.js'
import { createMockSummaryLogsRepository } from '#test/mock-repositories.js'
import { toSummaryLogId } from '#domain/summary-logs/ids.js'
import { createInMemorySummaryLogsRepository } from '#summary-logs/repository/inmemory.js'
import { summaryLogFactory } from '#summary-logs/repository/contract/test-data.js'

const mockRecordStatusTransition = vi.fn()

vi.mock('./metrics.js', () => ({
  summaryLogMetrics: {
    recordStatusTransition: (...args) => mockRecordStatusTransition(...args)
  }
}))

describe('markAsSubmissionFailed', () => {
  it('logs error when repository.update throws', async () => {
    const summaryLogId = toSummaryLogId('test-id')
    const logger = createMockLogger()
    const repository = createMockSummaryLogsRepository({
      findById: vi.fn().mockResolvedValue({
        version: 1,
        summaryLog: {
          status: SUMMARY_LOG_STATUS.SUBMITTING,
          meta: { PROCESSING_TYPE: 'exporter' }
        }
      }),
      update: vi.fn().mockRejectedValue(new Error('db error'))
    })

    await markAsSubmissionFailed(summaryLogId, 1, repository, logger)

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        err: expect.any(Error),
        message: `Failed to mark summary log as submission_failed, summaryLogId=${summaryLogId}`
      })
    )
    expect(mockRecordStatusTransition).not.toHaveBeenCalled()
  })

  it('logs an error when the summary log never reaches its version', async () => {
    const summaryLogId = toSummaryLogId(randomUUID())
    const logger = createMockLogger()
    const repository = createInMemorySummaryLogsRepository()(logger)

    await markAsSubmissionFailed(summaryLogId, 1, repository, logger)

    expect(logger.error).toHaveBeenCalledWith({
      err: expect.objectContaining({
        message: 'Consistency timeout waiting for minimum version'
      }),
      message: `Failed to mark summary log as submission_failed, summaryLogId=${summaryLogId}`
    })
  })
})

describe('markAsValidationFailed', () => {
  it('records a validation_failed status transition metric', async () => {
    const summaryLogId = toSummaryLogId('test-id')
    const logger = createMockLogger()
    const repository = createMockSummaryLogsRepository({
      findById: vi.fn().mockResolvedValue({
        version: 1,
        summaryLog: {
          status: SUMMARY_LOG_STATUS.VALIDATING,
          meta: { PROCESSING_TYPE: 'reprocessor_input' }
        }
      }),
      update: vi.fn().mockResolvedValue(undefined)
    })

    await markAsValidationFailed(summaryLogId, 1, repository, logger)

    expect(mockRecordStatusTransition).toHaveBeenCalledWith({
      status: SUMMARY_LOG_STATUS.VALIDATION_FAILED,
      processingType: 'reprocessor_input'
    })
  })
})

describe('marking a failed command at the version it was given', () => {
  it('marks a log inserted before the store has caught up as validation failed', async () => {
    const summaryLogId = toSummaryLogId(randomUUID())
    const logger = createMockLogger()
    const repository = createInMemorySummaryLogsRepository()(logger)
    const insertedVersion = await repository.insert(
      summaryLogId,
      summaryLogFactory.validating()
    )
    expect(await repository.findById(summaryLogId)).toBeNull()

    await markAsValidationFailed(
      summaryLogId,
      insertedVersion,
      repository,
      logger
    )

    const { summaryLog } = await repository.findById(
      summaryLogId,
      insertedVersion + 1
    )
    expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATION_FAILED)
  })

  it('marks a log inserted before the store has caught up as submission failed', async () => {
    const summaryLogId = toSummaryLogId(randomUUID())
    const logger = createMockLogger()
    const repository = createInMemorySummaryLogsRepository()(logger)
    const insertedVersion = await repository.insert(
      summaryLogId,
      summaryLogFactory.submitting()
    )
    expect(await repository.findById(summaryLogId)).toBeNull()

    await markAsSubmissionFailed(
      summaryLogId,
      insertedVersion,
      repository,
      logger
    )

    const { summaryLog } = await repository.findById(
      summaryLogId,
      insertedVersion + 1
    )
    expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMISSION_FAILED)
  })
})
