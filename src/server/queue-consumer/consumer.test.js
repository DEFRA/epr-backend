import { Consumer } from 'sqs-consumer'
import {
  GetQueueUrlCommand,
  GetQueueAttributesCommand
} from '@aws-sdk/client-sqs'

import { createCommandQueueConsumer } from './consumer.js'
import { summaryLogCommandHandlers } from '#summary-logs/application/summary-log-commands.js'
import {
  calculateExpiresAt,
  SUMMARY_LOG_STATUS
} from '#summary-logs/domain/status.js'
import { PermanentError } from '#server/queue-consumer/permanent-error.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import {
  createInMemorySummaryLogsRepository,
  buildSummaryLogCommit,
  summaryLogFactory,
  seedSummaryLog,
  seedSummaryLogUpdate
} from '#summary-logs/test-support.js'
import {
  createInMemoryReportsRepository,
  DEFAULT_ORG_ID,
  DEFAULT_ORG_NUMBER,
  DEFAULT_REG_ID,
  DEFAULT_REG_NUMBER,
  createAndSubmitReport
} from '#reports/test-support.js'
import { createReportsService } from '#reports/application/report-service.js'
import { calendarDate } from '#common/helpers/date-formatter.js'
import { nextYear, toYear } from '#common/helpers/dates/year.js'
import { toSummaryLogId } from '#summary-logs/domain/ids.js'
import {
  PROCESSING_TYPES,
  SUMMARY_LOG_META_FIELDS
} from '#summary-logs/domain/meta-fields.js'
import { createMockLogger } from '#test/mock-logger.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

vi.mock('sqs-consumer')
vi.mock('@aws-sdk/client-sqs', () => ({
  GetQueueUrlCommand: vi.fn(),
  GetQueueAttributesCommand: vi.fn()
}))
vi.mock('#summary-logs/application/validate.js')
vi.mock('#summary-logs/application/metrics.js')

/**
 * Stores a registered-only summary log as submission finds it: validated
 * against no prior submission, carrying the commit validation saved, and
 * submitting.
 *
 * @param {import('#summary-logs/repository/port.js').SummaryLogsRepository} repository
 * @param {string} id
 * @param {Record<string, unknown>} overrides
 */
const insertSubmitting = async (repository, id, overrides) => {
  const summaryLogId = toSummaryLogId(id)
  await seedSummaryLog(
    repository,
    summaryLogId,
    summaryLogFactory.validating({
      organisationNumber: DEFAULT_ORG_NUMBER,
      registrationNumber: DEFAULT_REG_NUMBER,
      ...overrides
    })
  )
  await seedSummaryLogUpdate(repository, summaryLogId, 1, {
    status: SUMMARY_LOG_STATUS.SUBMITTING,
    expiresAt: calculateExpiresAt(SUMMARY_LOG_STATUS.SUBMITTING),
    commit: buildSummaryLogCommit()
  })
}

const REGISTERED_ONLY_META = {
  [SUMMARY_LOG_META_FIELDS.PROCESSING_TYPE]:
    PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY
}

/** A year with templates, as the year of a log that validation passed. */
const LOG_YEAR = toYear(2026)

/** @param {import('#common/helpers/dates/year.js').Year} year */
const reportIn = (year) => ({
  year,
  startDate: calendarDate(`${year}-01-01`),
  endDate: calendarDate(`${year}-01-31`),
  dueDate: calendarDate(`${year}-02-15`)
})

/**
 * The version a command message carries. Every summary log these tests store
 * is at that version or later, so a command reads it at once.
 */
const QUEUED_VERSION = 1

const TEST_USER = {
  id: 'test-user',
  email: 'test-user@example.com',
  scope: ['some-scope'],
  role: null
}

const { createSummaryLogsValidator } =
  await import('#summary-logs/application/validate.js')
const { summaryLogMetrics } =
  await import('#summary-logs/application/metrics.js')

describe('createCommandQueueConsumer', () => {
  let sqsClient
  let logger
  let summaryLogsRepository
  let organisationAdministrationRepository
  let organisationReadRepository
  let wasteBalanceService
  let reportsRepository
  let summaryLogExtractor
  let onSummaryLogUploaded
  let mockConsumer
  let eventHandlers
  /** @type {import('#common/helpers/lagging-store.js').LaggingStores} */
  let laggingStores

  beforeEach(() => {
    eventHandlers = {}

    sqsClient = {
      send: vi.fn().mockImplementation((command) => {
        if (command instanceof GetQueueAttributesCommand) {
          return Promise.resolve({
            Attributes: {
              RedrivePolicy: JSON.stringify({ maxReceiveCount: '2' })
            }
          })
        }
        return Promise.resolve({
          QueueUrl: 'http://localhost:4566/000000000000/test-queue'
        })
      })
    }

    logger = createMockLogger()

    laggingStores = createLaggingStores()
    summaryLogsRepository =
      createInMemorySummaryLogsRepository(laggingStores)(logger)

    organisationAdministrationRepository = {}
    organisationReadRepository = {
      findByOrganisationNumberInYear: async () => ({
        registrations: { [DEFAULT_REG_NUMBER]: {} }
      })
    }
    wasteBalanceService = {
      commitSummaryLogSubmittedEvent: vi.fn().mockResolvedValue([])
    }
    reportsRepository = createInMemoryReportsRepository(
      undefined,
      laggingStores
    )()
    summaryLogExtractor = {}
    onSummaryLogUploaded = vi.fn().mockResolvedValue(undefined)

    mockConsumer = {
      on: vi.fn((event, handler) => {
        eventHandlers[event] = handler
      }),
      start: vi.fn(),
      stop: vi.fn()
    }

    vi.mocked(Consumer.create).mockReturnValue(
      /** @type {import('sqs-consumer').Consumer} */ (
        /** @type {unknown} */ (mockConsumer)
      )
    )
    vi.mocked(GetQueueUrlCommand).mockImplementation(function (params) {
      const self = /** @type {any} */ (this)
      self.QueueName = /** @type {any} */ (params).QueueName
    })
    vi.mocked(GetQueueAttributesCommand).mockImplementation(function () {})
    vi.mocked(createSummaryLogsValidator).mockReturnValue(vi.fn())
    vi.mocked(summaryLogMetrics.timedSubmission).mockImplementation((_, fn) =>
      Promise.resolve(fn())
    )
    vi.mocked(summaryLogMetrics).recordWasteRecordsCreated = vi.fn()
    vi.mocked(summaryLogMetrics).recordWasteRecordsUpdated = vi.fn()
    vi.mocked(summaryLogMetrics).recordStatusTransition = vi.fn()
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  const createConsumer = () =>
    createCommandQueueConsumer(
      {
        sqsClient,
        queueName: 'test-queue',
        logger,
        summaryLogsRepository,
        organisationAdministrationRepository,
        organisationReadRepository,
        wasteBalanceService,
        reportsService: createReportsService(reportsRepository),
        summaryLogExtractor,
        onSummaryLogUploaded
      },
      summaryLogCommandHandlers
    )

  describe('handler registration', () => {
    it('throws when no handlers are registered', async () => {
      await expect(
        createCommandQueueConsumer(
          {
            sqsClient,
            queueName: 'test-queue',
            logger,
            summaryLogsRepository,
            organisationAdministrationRepository,
            wasteBalanceService,
            summaryLogExtractor
          },
          []
        )
      ).rejects.toThrow('At least one command handler must be registered')
    })
  })

  describe('queue URL resolution', () => {
    it('looks up queue URL by name', async () => {
      await createConsumer()

      expect(sqsClient.send).toHaveBeenCalledWith({ QueueName: 'test-queue' })
    })

    it('logs resolved queue URL', async () => {
      await createConsumer()

      expect(logger.info).toHaveBeenCalledWith({
        message:
          'Resolved queue URL: http://localhost:4566/000000000000/test-queue for queueName=test-queue'
      })
    })

    it('throws if queue not found', async () => {
      sqsClient.send.mockResolvedValue({ QueueUrl: undefined })

      await expect(createConsumer()).rejects.toThrow(
        'Queue not found: test-queue'
      )
    })

    it('logs redrive policy maxReceiveCount', async () => {
      await createConsumer()

      expect(logger.info).toHaveBeenCalledWith({
        message:
          'Queue redrive policy: maxReceiveCount=2 for queueName=test-queue'
      })
    })

    it('warns when no redrive policy is configured', async () => {
      sqsClient.send.mockImplementation((command) => {
        if (command instanceof GetQueueAttributesCommand) {
          return Promise.resolve({ Attributes: {} })
        }
        return Promise.resolve({
          QueueUrl: 'http://localhost:4566/000000000000/test-queue'
        })
      })

      await createConsumer()

      expect(logger.warn).toHaveBeenCalledWith({
        message:
          'No redrive policy configured for queueName=test-queue; transient errors on final retry will not be marked as failed'
      })
    })
  })

  describe('consumer creation', () => {
    it('creates consumer with resolved queue URL and SQS client', async () => {
      await createConsumer()

      expect(Consumer.create).toHaveBeenCalledWith({
        queueUrl: 'http://localhost:4566/000000000000/test-queue',
        sqs: sqsClient,
        handleMessage: expect.any(Function),
        handleMessageTimeout: 300000,
        terminateVisibilityTimeout: 1,
        attributeNames: ['ApproximateReceiveCount']
      })
    })

    it('returns the consumer instance', async () => {
      const result = await createConsumer()

      expect(result).toBe(mockConsumer)
    })

    it.each(['error', 'processing_error', 'timeout_error'])(
      'attaches %s handler',
      async (event) => {
        await createConsumer()

        expect(mockConsumer.on).toHaveBeenCalledWith(
          event,
          expect.any(Function)
        )
      }
    )
  })

  describe('error event handlers', () => {
    it('logs error on error event', async () => {
      await createConsumer()
      const error = new Error('Connection failed')

      eventHandlers.error(error)

      expect(logger.error).toHaveBeenCalledWith({
        err: error,
        message: 'SQS consumer error',
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.CONNECTION_FAILURE
        }
      })
    })

    it('logs warning on processing_error event', async () => {
      await createConsumer()
      const error = new Error('Processing failed')

      eventHandlers.processing_error(error)

      expect(logger.warn).toHaveBeenCalledWith({
        err: error,
        message: 'SQS message processing error',
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
        }
      })
    })

    it('logs timeout error with command info and marks as failed', async () => {
      await createConsumer()
      const error = new Error('Timeout')
      const message = {
        MessageId: 'msg-123',
        Body: JSON.stringify({
          command: 'validate',
          summaryLogId: 'summary-123',
          version: QUEUED_VERSION
        })
      }

      await eventHandlers.timeout_error(error, message)

      expect(logger.error).toHaveBeenCalledWith({
        err: error,
        message:
          'Command timed out: validate for summaryLogId=summary-123 messageId=msg-123',
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
        }
      })
    })

    it('marks summary log as validation_failed on validate timeout', async () => {
      await summaryLogsRepository.insert(
        'summary-123',
        summaryLogFactory.validating()
      )
      await laggingStores.settled()

      await createConsumer()
      const error = new Error('Timeout')
      const message = {
        MessageId: 'msg-123',
        Body: JSON.stringify({
          command: 'validate',
          summaryLogId: 'summary-123',
          version: QUEUED_VERSION
        })
      }

      await eventHandlers.timeout_error(error, message)

      const { summaryLog } = await summaryLogsRepository.findById(
        'summary-123',
        2
      )
      expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATION_FAILED)
    })

    it('marks summary log as submission_failed on submit timeout', async () => {
      await summaryLogsRepository.insert(
        'summary-123',
        summaryLogFactory.submitting()
      )
      await laggingStores.settled()

      await createConsumer()
      const error = new Error('Timeout')
      const message = {
        MessageId: 'msg-123',
        Body: JSON.stringify({
          command: 'submit',
          summaryLogId: 'summary-123',
          version: QUEUED_VERSION,
          user: TEST_USER
        })
      }

      await eventHandlers.timeout_error(error, message)

      const { summaryLog } = await summaryLogsRepository.findById(
        'summary-123',
        2
      )
      expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMISSION_FAILED)
    })

    it('logs timeout with messageId when message body is invalid', async () => {
      await createConsumer()
      const error = new Error('Timeout')
      const message = {
        MessageId: 'msg-456',
        Body: 'not json'
      }

      await eventHandlers.timeout_error(error, message)

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Command timed out for messageId=msg-456'
        })
      )
    })

    it('creates child logger for timeout_error when context.traceId is present', async () => {
      const childLogger = {
        info: vi.fn(),
        error: vi.fn(),
        warn: vi.fn(),
        child: vi.fn()
      }
      logger.child.mockReturnValue(childLogger)

      await summaryLogsRepository.insert(
        'summary-123',
        summaryLogFactory.validating()
      )
      await laggingStores.settled()

      await createConsumer()
      const error = new Error('Timeout')
      const message = {
        MessageId: 'msg-123',
        Body: JSON.stringify({
          command: 'validate',
          summaryLogId: 'summary-123',
          version: QUEUED_VERSION,
          context: { traceId: 'trace-abc-123' }
        })
      }

      await eventHandlers.timeout_error(error, message)

      expect(logger.child).toHaveBeenCalledWith({
        trace: { id: 'trace-abc-123' }
      })
      expect(childLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Command timed out: validate')
        })
      )
    })

    it('uses global logger for timeout_error when context is absent', async () => {
      await summaryLogsRepository.insert(
        'summary-123',
        summaryLogFactory.validating()
      )
      await laggingStores.settled()

      await createConsumer()
      const error = new Error('Timeout')
      const message = {
        MessageId: 'msg-123',
        Body: JSON.stringify({
          command: 'validate',
          summaryLogId: 'summary-123',
          version: QUEUED_VERSION
        })
      }

      await eventHandlers.timeout_error(error, message)

      expect(logger.child).not.toHaveBeenCalled()
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Command timed out: validate')
        })
      )
    })
  })

  describe('message handling', () => {
    let handleMessage

    beforeEach(async () => {
      await createConsumer()
      handleMessage = /** @type {{ mock: { calls: Array<Array<any>> } }} */ (
        /** @type {unknown} */ (Consumer.create)
      ).mock.calls[0][0].handleMessage
    })

    describe('message parsing', () => {
      it('throws for invalid JSON so SQS retries and sends to DLQ', async () => {
        const message = {
          MessageId: 'msg-123',
          Body: 'not valid json'
        }

        await expect(handleMessage(message)).rejects.toThrow(
          'Unparseable command message, messageId=msg-123'
        )

        expect(logger.error).toHaveBeenCalledWith({
          message: 'Failed to parse SQS message body for messageId=msg-123',
          event: {
            category: LOGGING_EVENT_CATEGORIES.SERVER,
            action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
          }
        })
      })

      it('uses unknown as fallback when MessageId is missing', async () => {
        const message = { Body: 'not valid json' }

        await expect(handleMessage(message)).rejects.toThrow(
          'Unparseable command message, messageId=undefined'
        )

        expect(logger.error).toHaveBeenCalledWith({
          message: 'Failed to parse SQS message body for messageId=unknown',
          event: {
            category: LOGGING_EVENT_CATEGORIES.SERVER,
            action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
          }
        })
      })

      it('throws for missing body so SQS retries and sends to DLQ', async () => {
        const message = { MessageId: 'msg-123' }

        await expect(handleMessage(message)).rejects.toThrow(
          'Unparseable command message, messageId=msg-123'
        )

        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              'Invalid command message for messageId=msg-123: "command" is required'
          })
        )
      })

      it('throws for missing command field so SQS retries and sends to DLQ', async () => {
        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({ summaryLogId: 'log-123' })
        }

        await expect(handleMessage(message)).rejects.toThrow(
          'Unparseable command message, messageId=msg-123'
        )

        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              'Invalid command message for messageId=msg-123: "command" is required'
          })
        )
      })

      it('throws for missing summaryLogId field so SQS retries and sends to DLQ', async () => {
        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({ command: 'validate' })
        }

        await expect(handleMessage(message)).rejects.toThrow(
          'Unparseable command message, messageId=msg-123'
        )

        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              'Invalid command message for messageId=msg-123: "summaryLogId" is required'
          })
        )
      })

      it('throws for invalid command type so SQS retries and sends to DLQ', async () => {
        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({ command: 'unknown', summaryLogId: 'log-123' })
        }

        await expect(handleMessage(message)).rejects.toThrow(
          'Unparseable command message, messageId=msg-123'
        )

        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              'Invalid command message for messageId=msg-123: "command" must be one of [validate, submit]'
          })
        )
      })
    })

    describe('trace context', () => {
      it('creates child logger with trace ID when context.traceId is present', async () => {
        const childLogger = {
          info: vi.fn(),
          error: vi.fn(),
          warn: vi.fn(),
          child: vi.fn()
        }
        logger.child.mockReturnValue(childLogger)

        const mockValidator = vi.fn()
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({
            command: 'validate',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION,
            context: { traceId: 'trace-abc-123' }
          })
        }

        await handleMessage(message)

        expect(logger.child).toHaveBeenCalledWith({
          trace: { id: 'trace-abc-123' }
        })
        expect(childLogger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('Processing command: validate')
          })
        )
        expect(childLogger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('Command completed: validate')
          })
        )
      })

      it('uses global logger when context is absent', async () => {
        const mockValidator = vi.fn()
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({
            command: 'validate',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION
          })
        }

        await handleMessage(message)

        expect(logger.child).not.toHaveBeenCalled()
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('Processing command: validate')
          })
        )
      })

      it('uses global logger when context.traceId is absent', async () => {
        const mockValidator = vi.fn()
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({
            command: 'validate',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION,
            context: {}
          })
        }

        await handleMessage(message)

        expect(logger.child).not.toHaveBeenCalled()
      })

      it('strips context from payload before passing to handler', async () => {
        const childLogger = {
          info: vi.fn(),
          error: vi.fn(),
          warn: vi.fn(),
          child: vi.fn()
        }
        logger.child.mockReturnValue(childLogger)

        const mockValidator = vi.fn()
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({
            command: 'validate',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION,
            context: { traceId: 'trace-abc-123' }
          })
        }

        await handleMessage(message)

        expect(mockValidator).toHaveBeenCalledWith('log-123', QUEUED_VERSION)
      })

      it('passes child logger through deps to handler.execute', async () => {
        const childLogger = {
          info: vi.fn(),
          error: vi.fn(),
          warn: vi.fn(),
          child: vi.fn()
        }
        logger.child.mockReturnValue(childLogger)

        await insertSubmitting(summaryLogsRepository, 'log-123', {
          meta: REGISTERED_ONLY_META,
          file: { id: 'file-456', name: 'test-file.xlsx' }
        })

        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({
            command: 'submit',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION,
            user: TEST_USER,
            context: { traceId: 'trace-abc-123' }
          })
        }

        await handleMessage(message)

        // Submit handler calls summaryLogsRepository.update which uses logger from deps.
        // The child logger should be in the deps passed through.
        expect(childLogger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('Command completed: submit')
          })
        )
      })

      it('passes child logger through deps to handleCommandError on failure', async () => {
        const childLogger = {
          info: vi.fn(),
          error: vi.fn(),
          warn: vi.fn(),
          child: vi.fn()
        }
        logger.child.mockReturnValue(childLogger)

        const transientError = new Error('Database timeout')
        const mockValidator = vi.fn().mockRejectedValue(transientError)
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const message = {
          MessageId: 'msg-123',
          ReceiptHandle: 'receipt-123',
          Attributes: { ApproximateReceiveCount: '1' },
          Body: JSON.stringify({
            command: 'validate',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION,
            context: { traceId: 'trace-abc-123' }
          })
        }

        await expect(handleMessage(message)).rejects.toThrow('Database timeout')

        expect(childLogger.warn).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('Command failed')
          })
        )
        // Global logger should NOT get the command error
        expect(logger.warn).not.toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('Command failed')
          })
        )
      })
    })

    describe('validate command', () => {
      it('processes validate command successfully', async () => {
        const mockValidator = vi.fn()
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({
            command: 'validate',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION
          })
        }

        await handleMessage(message)

        expect(mockValidator).toHaveBeenCalledWith('log-123', QUEUED_VERSION)
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              'Command completed: validate for summaryLogId=log-123 messageId=msg-123'
          })
        )
      })

      describe('permanent errors', () => {
        it('marks as validation_failed when validate command fails with PermanentError', async () => {
          const mockValidator = vi
            .fn()
            .mockRejectedValue(
              new PermanentError('Summary log not found: summaryLogId=log-123')
            )
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          await summaryLogsRepository.insert(
            'log-123',
            summaryLogFactory.validating()
          )
          await laggingStores.settled()

          const message = {
            MessageId: 'msg-123',
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await handleMessage(message)

          const { summaryLog } = await summaryLogsRepository.findById(
            'log-123',
            2
          )
          expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATION_FAILED)
        })

        it('logs an error when the summary log never reaches its version during failure handling', async () => {
          const mockValidator = vi
            .fn()
            .mockRejectedValue(new PermanentError('Validation failed'))
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          const message = {
            MessageId: 'msg-123',
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await handleMessage(message)

          expect(logger.error).toHaveBeenCalledWith({
            err: expect.objectContaining({
              message: 'Consistency timeout waiting for minimum version'
            }),
            message:
              'Failed to mark summary log as validation_failed, summaryLogId=log-123'
          })
        })

        it('skips marking as failed if not in processing status', async () => {
          const mockValidator = vi
            .fn()
            .mockRejectedValue(
              new PermanentError('Summary log not found: summaryLogId=log-123')
            )
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          await summaryLogsRepository.insert(
            'log-123',
            summaryLogFactory.validated()
          )
          await laggingStores.settled()

          const message = {
            MessageId: 'msg-123',
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await handleMessage(message)

          const result = await summaryLogsRepository.findById('log-123')
          expect(result.version).toBe(1)
          expect(result.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
        })

        it('logs error when marking as failed fails', async () => {
          const mockValidator = vi
            .fn()
            .mockRejectedValue(
              new PermanentError('Summary log not found: summaryLogId=log-123')
            )
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          await summaryLogsRepository.insert(
            'log-123',
            summaryLogFactory.validating()
          )
          await laggingStores.settled()
          // The in-memory repo only throws Boom; an infra-level update failure
          // has no in-memory twin, so a throwing override exercises the catch.
          const updateError = new Error('Database error')
          summaryLogsRepository.update = vi.fn().mockRejectedValue(updateError)

          const message = {
            MessageId: 'msg-123',
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await handleMessage(message)

          expect(logger.error).toHaveBeenCalledWith({
            err: updateError,
            message:
              'Failed to mark summary log as validation_failed, summaryLogId=log-123'
          })
        })
      })

      describe('transient errors', () => {
        it('rethrows transient errors for SQS retry', async () => {
          const transientError = new Error('Database timeout')
          const mockValidator = vi.fn().mockRejectedValue(transientError)
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '1' },
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await expect(handleMessage(message)).rejects.toThrow(
            'Database timeout'
          )
        })

        it('does not mark as failed for transient errors on non-final attempt', async () => {
          const mockValidator = vi
            .fn()
            .mockRejectedValue(new Error('Database timeout'))
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          await summaryLogsRepository.insert(
            'log-123',
            summaryLogFactory.validating()
          )
          await laggingStores.settled()

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '1' },
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await handleMessage(message).catch(() => {})

          const result = await summaryLogsRepository.findById('log-123')
          expect(result.version).toBe(1)
          expect(result.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATING)
        })

        it('does not mark as failed when Attributes are missing', async () => {
          const mockValidator = vi
            .fn()
            .mockRejectedValue(new Error('Database timeout'))
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          await summaryLogsRepository.insert(
            'log-123',
            summaryLogFactory.validating()
          )
          await laggingStores.settled()

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await handleMessage(message).catch(() => {})

          const result = await summaryLogsRepository.findById('log-123')
          expect(result.version).toBe(1)
          expect(result.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATING)
        })

        it('marks as failed on final attempt before rethrowing', async () => {
          const mockValidator = vi
            .fn()
            .mockRejectedValue(new Error('Database timeout'))
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          await summaryLogsRepository.insert(
            'log-123',
            summaryLogFactory.validating()
          )
          await laggingStores.settled()

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '2' },
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await expect(handleMessage(message)).rejects.toThrow(
            'Database timeout'
          )

          const { summaryLog } = await summaryLogsRepository.findById(
            'log-123',
            2
          )
          expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATION_FAILED)
        })

        it('logs non-final transient errors as warnings', async () => {
          const transientError = new Error('Database timeout')
          const mockValidator = vi.fn().mockRejectedValue(transientError)
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '1' },
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await handleMessage(message).catch(() => {})

          expect(logger.warn).toHaveBeenCalledWith(
            expect.objectContaining({
              err: transientError,
              message: expect.stringContaining(
                'Command failed (transient, will retry)'
              )
            })
          )
        })

        it('logs final transient attempt as error', async () => {
          const transientError = new Error('Database timeout')
          const mockValidator = vi.fn().mockRejectedValue(transientError)
          vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

          await summaryLogsRepository.insert(
            'log-123',
            summaryLogFactory.validating()
          )
          await laggingStores.settled()

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '2' },
            Body: JSON.stringify({
              command: 'validate',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION
            })
          }

          await handleMessage(message).catch(() => {})

          expect(logger.error).toHaveBeenCalledWith(
            expect.objectContaining({
              err: transientError,
              message: expect.stringContaining(
                'Command failed (transient, final attempt)'
              )
            })
          )
        })
      })
    })

    describe('submit command', () => {
      const seedSubmitting = (id = 'log-123') =>
        insertSubmitting(summaryLogsRepository, id, {
          meta: REGISTERED_ONLY_META,
          file: { id: 'file-456', name: 'test-file.xlsx' }
        })

      it('processes submit command successfully', async () => {
        await seedSubmitting()

        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({
            command: 'submit',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION,
            user: TEST_USER
          })
        }

        await handleMessage(message)

        const { summaryLog } = await summaryLogsRepository.findById(
          'log-123',
          3
        )
        expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMITTED)
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              'Summary log submission started: summaryLogId=log-123, fileId=file-456, filename=test-file.xlsx',
            event: expect.objectContaining({
              category: 'server',
              action: 'start_success'
            })
          })
        )
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message:
              'Summary log submitted: summaryLogId=log-123, fileId=file-456, filename=test-file.xlsx, created=0, updated=0',
            event: expect.objectContaining({
              category: 'server',
              action: 'process_success'
            })
          })
        )
      })

      it('records metrics during submission', async () => {
        await seedSubmitting()

        vi.mocked(summaryLogMetrics.timedSubmission).mockImplementation(
          (_, fn) => Promise.resolve(fn())
        )

        const message = {
          MessageId: 'msg-123',
          Body: JSON.stringify({
            command: 'submit',
            summaryLogId: 'log-123',
            version: QUEUED_VERSION,
            user: TEST_USER
          })
        }

        await handleMessage(message)

        expect(summaryLogMetrics.timedSubmission).toHaveBeenCalled()
        expect(summaryLogMetrics.recordWasteRecordsCreated).toHaveBeenCalled()
        expect(summaryLogMetrics.recordWasteRecordsUpdated).toHaveBeenCalled()
        expect(summaryLogMetrics.recordStatusTransition).toHaveBeenCalled()
      })

      describe('permanent errors', () => {
        it('marks as failed when summary log not in submitting status', async () => {
          await summaryLogsRepository.insert(
            'log-123',
            summaryLogFactory.validated()
          )
          await laggingStores.settled()

          const message = {
            MessageId: 'msg-123',
            Body: JSON.stringify({
              command: 'submit',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION,
              user: TEST_USER
            })
          }

          await handleMessage(message)

          expect(logger.error).toHaveBeenCalledWith(
            expect.objectContaining({
              err: expect.objectContaining({
                message: expect.stringContaining('must be in submitting status')
              })
            })
          )
        })

        /**
         * @param {string} createdAt
         * @param {Partial<import('#reports/repository/port.js').CreateReportParams>} [reportOverrides]
         */
        const submitLogCreatedAt = async (
          createdAt,
          reportOverrides = reportIn(LOG_YEAR)
        ) => {
          await insertSubmitting(summaryLogsRepository, 'log-123', {
            organisationId: DEFAULT_ORG_ID,
            registrationId: DEFAULT_REG_ID,
            organisationNumber: DEFAULT_ORG_NUMBER,
            registrationNumber: DEFAULT_REG_NUMBER,
            year: LOG_YEAR,
            createdAt,
            meta: REGISTERED_ONLY_META
          })
          await createAndSubmitReport(
            reportsRepository,
            laggingStores,
            reportOverrides
          )

          await handleMessage({
            MessageId: 'msg-123',
            Body: JSON.stringify({
              command: 'submit',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION,
              user: TEST_USER
            })
          })

          const { summaryLog } = await summaryLogsRepository.findById(
            'log-123',
            3
          )
          return summaryLog
        }

        it('marks as submission_failed when a report was submitted after the log was created', async () => {
          const summaryLog = await submitLogCreatedAt(
            '2024-01-01T00:00:00.000Z'
          )

          expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMISSION_FAILED)
          expect(logger.error).toHaveBeenCalledWith(
            expect.objectContaining({
              err: expect.objectContaining({
                message:
                  'Summary log log-123 is stale: a report was submitted for this registration and year after the summary log was created'
              })
            })
          )
        })

        it('submits when the only report was submitted before the log was created', async () => {
          const anHourFromNow = new Date(Date.now() + 60 * 60 * 1000)

          const summaryLog = await submitLogCreatedAt(
            anHourFromNow.toISOString()
          )

          expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMITTED)
        })

        it('submits when the report submitted after the log was created is for a different year', async () => {
          const summaryLog = await submitLogCreatedAt(
            '2024-01-01T00:00:00.000Z',
            reportIn(nextYear(LOG_YEAR))
          )

          expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMITTED)
        })
      })

      describe('transient errors', () => {
        it('rethrows transient errors for SQS retry', async () => {
          const syncError = new Error('Sync failed')
          vi.mocked(summaryLogMetrics).timedSubmission.mockRejectedValue(
            syncError
          )

          await seedSubmitting()

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '1' },
            Body: JSON.stringify({
              command: 'submit',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION,
              user: TEST_USER
            })
          }

          await expect(handleMessage(message)).rejects.toThrow('Sync failed')
        })

        it('rethrows for SQS retry when the summary log never reaches its version', async () => {
          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '1' },
            Body: JSON.stringify({
              command: 'submit',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION,
              user: TEST_USER
            })
          }

          await expect(handleMessage(message)).rejects.toThrow(
            'Consistency timeout waiting for minimum version'
          )
        })

        it('does not mark as failed for transient errors on non-final attempt', async () => {
          const syncError = new Error('Sync failed')
          vi.mocked(summaryLogMetrics).timedSubmission.mockRejectedValue(
            syncError
          )

          await seedSubmitting()

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '1' },
            Body: JSON.stringify({
              command: 'submit',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION,
              user: TEST_USER
            })
          }

          await handleMessage(message).catch(() => {})

          const result = await summaryLogsRepository.findById('log-123')
          expect(result.version).toBe(2)
          expect(result.summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMITTING)
        })

        it('marks as failed on final attempt before rethrowing', async () => {
          const syncError = new Error('Sync failed')
          vi.mocked(summaryLogMetrics).timedSubmission.mockRejectedValue(
            syncError
          )

          await seedSubmitting()

          const message = {
            MessageId: 'msg-123',
            ReceiptHandle: 'receipt-123',
            Attributes: { ApproximateReceiveCount: '2' },
            Body: JSON.stringify({
              command: 'submit',
              summaryLogId: 'log-123',
              version: QUEUED_VERSION,
              user: TEST_USER
            })
          }

          await expect(handleMessage(message)).rejects.toThrow('Sync failed')

          const { summaryLog } = await summaryLogsRepository.findById(
            'log-123',
            3
          )
          expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMISSION_FAILED)
        })
      })
    })
  })
})
