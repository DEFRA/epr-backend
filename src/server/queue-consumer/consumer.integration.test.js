import assert from 'node:assert'
import { describe, expect, vi, beforeEach } from 'vitest'
import {
  SendMessageCommand,
  GetQueueUrlCommand,
  GetQueueAttributesCommand,
  CreateQueueCommand,
  ReceiveMessageCommand
} from '@aws-sdk/client-sqs'
import { it } from '#vite/fixtures/sqs.js'
import { createCommandQueueConsumer } from './consumer.js'
import { summaryLogCommandHandlers } from './summary-log-commands.js'
import { createSqsCommandExecutor } from '#adapters/sqs-command-executor/sqs-command-executor.js'
import { createSummaryLogsValidator } from '#application/summary-logs/validate.js'
import { submitSummaryLog } from '#application/summary-logs/submit.js'
import { PermanentError } from '#server/queue-consumer/permanent-error.js'
import { SUMMARY_LOG_STATUS } from '#domain/summary-logs/status.js'
import { createInMemorySummaryLogsRepository } from '#summary-logs/repository/inmemory.js'
import { summaryLogFactory } from '#summary-logs/repository/contract/test-data.js'
import { createMockLogger } from '#test/mock-logger.js'
import { toSummaryLogId } from '#domain/summary-logs/ids.js'

vi.mock('#application/summary-logs/validate.js')
vi.mock('#application/summary-logs/submit.js')

// Force the producer to emit envelope context so these tests exercise the
// real message shape consumers see in production. Without this, getTraceId()
// returns undefined outside a Hapi request and the producer omits context,
// which is how the PAE-1340 envelope regression slipped past CI.
vi.mock('@defra/hapi-tracing', () => ({
  getTraceId: vi.fn(() => 'trace-integration-test')
}))

const TEST_TIMEOUT = 60000

const VERSION = 3

/**
 * Stops the consumer and waits for it to fully stop.
 * @param {import('sqs-consumer').Consumer} consumer
 * @returns {Promise<void>}
 */
const stopConsumerAndWait = (consumer) => {
  return new Promise((resolve) => {
    if (!consumer.status.isRunning) {
      resolve()
      return
    }
    consumer.on('stopped', () => resolve())
    consumer.stop()
  })
}

/**
 * Integration tests for SQS command queue consumer.
 *
 * These tests verify the consumer's interaction with a real SQS queue
 * (via Floci). They focus on:
 * - Queue connection and URL resolution
 * - Message receipt and deletion
 * - Error handling at the SQS level
 *
 * The consumer's internal message handling (validation, submission) is
 * tested in the unit tests. Here we inject mock dependencies to isolate
 * the SQS behaviour.
 */
describe('SQS command queue consumer integration', () => {
  let logger
  let summaryLogsRepository
  let organisationAdministrationRepository
  let wasteBalanceService
  let summaryLogExtractor

  beforeEach(() => {
    vi.resetAllMocks()

    // child() returns the same mock, so a trace-bound child and the global
    // logger are one object — every assertion sees the same spies.
    logger = createMockLogger()

    summaryLogsRepository = createInMemorySummaryLogsRepository()(logger)

    organisationAdministrationRepository = {}
    wasteBalanceService = {}

    // Mock extractor - not used in these tests but required by consumer
    summaryLogExtractor = {}

    // Set up mocks for command handlers
    const mockValidator = vi.fn().mockResolvedValue(undefined)
    vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)
    vi.mocked(submitSummaryLog).mockResolvedValue(undefined)
  })

  const createConsumer = (sqsClient) =>
    createCommandQueueConsumer(
      {
        sqsClient,
        queueName: sqsClient.queueName,
        logger,
        summaryLogsRepository,
        organisationAdministrationRepository,
        wasteBalanceService,
        summaryLogExtractor
      },
      summaryLogCommandHandlers
    )

  // Build the real producer so tests exercise the same envelope shape the
  // consumer receives in production. Hand-crafting JSON.stringify payloads
  // lets the producer and consumer drift silently, which is exactly what
  // happened with PAE-1340.
  const createExecutor = (sqsClient) =>
    createSqsCommandExecutor({
      sqsClient,
      queueName: sqsClient.queueName,
      logger
    })

  describe('queue connection', () => {
    it(
      'connects to queue and resolves URL by name',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const consumer = await createConsumer(sqsClient)

        expect(consumer).toBeDefined()
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('Resolved queue URL')
          })
        )
      }
    )

    it(
      'throws when queue does not exist',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        await expect(
          createCommandQueueConsumer(
            {
              sqsClient,
              queueName: 'nonexistent-queue',
              logger,
              summaryLogsRepository,
              organisationAdministrationRepository,
              wasteBalanceService,
              summaryLogExtractor
            },
            summaryLogCommandHandlers
          )
        ).rejects.toThrow()
      }
    )
  })

  describe('message lifecycle', () => {
    it(
      'calls validateSummaryLog when validate command received',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const mockValidator = vi.fn().mockResolvedValue(undefined)
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const executor = await createExecutor(sqsClient)

        // Send a validate command through the real producer so the envelope
        // (command + payload + context) matches the production message shape.
        const summaryLogId = toSummaryLogId(`validate-test-${Date.now()}`)
        await executor.summaryLogsWorker.validate(summaryLogId, VERSION)

        const consumer = await createConsumer(sqsClient)

        consumer.start()

        // Wait for validator to be called with correct summaryLogId
        await vi.waitFor(
          () => {
            expect(mockValidator).toHaveBeenCalledWith(summaryLogId, VERSION)
          },
          { timeout: 10000 }
        )

        await stopConsumerAndWait(consumer)
      }
    )

    it(
      'calls submitSummaryLog when submit command received',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const executor = await createExecutor(sqsClient)

        // Send a submit command through the real producer with a stubbed
        // Hapi request so extractUser projects the user onto the payload.
        const summaryLogId = toSummaryLogId(`submit-test-${Date.now()}`)
        const user = {
          id: 'user-123',
          email: 'test@example.com',
          scope: ['operator'],
          role: null
        }
        const request = {
          auth: { credentials: { ...user, issuer: 'test-issuer' } }
        }
        await executor.summaryLogsWorker.submit(summaryLogId, VERSION, request)

        const consumer = await createConsumer(sqsClient)

        consumer.start()

        // Wait for submitSummaryLog to be called with correct args
        await vi.waitFor(
          () => {
            expect(submitSummaryLog).toHaveBeenCalledWith(
              summaryLogId,
              VERSION,
              expect.objectContaining({
                logger,
                summaryLogsRepository,
                organisationAdministrationRepository,
                wasteBalanceService,
                summaryLogExtractor,
                user
              })
            )
          },
          { timeout: 10000 }
        )

        await stopConsumerAndWait(consumer)
      }
    )

    it(
      'deletes message from queue after successful processing',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const mockValidator = vi.fn().mockResolvedValue(undefined)
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const { QueueUrl: queueUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.queueName })
        )
        const { QueueUrl: dlqUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.dlqName })
        )

        const executor = await createExecutor(sqsClient)

        const summaryLogId = toSummaryLogId(`delete-on-success-${Date.now()}`)
        await executor.summaryLogsWorker.validate(summaryLogId, VERSION)

        const consumer = await createConsumer(sqsClient)

        consumer.start()

        // Wait for the command to be processed successfully
        await vi.waitFor(
          () => {
            expect(mockValidator).toHaveBeenCalledWith(summaryLogId, VERSION)
          },
          { timeout: 10000 }
        )

        await stopConsumerAndWait(consumer)

        // Wait for visibility timeout to expire so any undeleted message
        // reappears (VisibilityTimeout is 1s in test fixture)
        await new Promise((resolve) => setTimeout(resolve, 2000))

        // Message should be properly deleted — not still on the main queue
        const mainResponse = await sqsClient.send(
          new ReceiveMessageCommand({
            QueueUrl: queueUrl,
            WaitTimeSeconds: 2
          })
        )
        expect(mainResponse.Messages ?? []).toHaveLength(0)

        // Message should NOT have been redelivered to the DLQ either —
        // a successfully processed message must be deleted, not retried
        // until it exhausts maxReceiveCount
        const dlqResponse = await sqsClient.send(
          new ReceiveMessageCommand({
            QueueUrl: dlqUrl,
            WaitTimeSeconds: 2
          })
        )
        expect(dlqResponse.Messages ?? []).toHaveLength(0)
      }
    )

    it(
      'sends invalid message to DLQ after retries exhausted',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const { QueueUrl: queueUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.queueName })
        )
        const { QueueUrl: dlqUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.dlqName })
        )

        // Send invalid message (missing summaryLogId)
        await sqsClient.send(
          new SendMessageCommand({
            QueueUrl: queueUrl,
            MessageBody: JSON.stringify({
              command: 'validate',
              badField: 'test'
            })
          })
        )

        const consumer = await createConsumer(sqsClient)

        consumer.start()

        await vi.waitFor(
          () => {
            expect(logger.error).toHaveBeenCalledWith(
              expect.objectContaining({
                message: expect.stringContaining('Invalid command message')
              })
            )
          },
          { timeout: 10000 }
        )

        // Wait for message to land on DLQ after retries exhausted
        await vi.waitFor(
          async () => {
            const dlqResponse = await sqsClient.send(
              new ReceiveMessageCommand({
                QueueUrl: dlqUrl,
                WaitTimeSeconds: 0
              })
            )
            expect(dlqResponse.Messages).toHaveLength(1)

            assert(dlqResponse.Messages)
            const { Body } = dlqResponse.Messages[0]
            assert(Body)
            const dlqBody = JSON.parse(Body)
            expect(dlqBody.command).toBe('validate')
            expect(dlqBody.badField).toBe('test')
          },
          { timeout: 15000, interval: 500 }
        )

        await stopConsumerAndWait(consumer)
      }
    )

    it(
      'sends unknown command type to DLQ via Joi validation rejection',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const { QueueUrl: queueUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.queueName })
        )
        const { QueueUrl: dlqUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.dlqName })
        )

        // Send message with unknown command
        const uniqueId = `unknown-${Date.now()}`
        await sqsClient.send(
          new SendMessageCommand({
            QueueUrl: queueUrl,
            MessageBody: JSON.stringify({
              command: 'unknown',
              summaryLogId: uniqueId
            })
          })
        )

        const consumer = await createConsumer(sqsClient)

        consumer.start()

        await vi.waitFor(
          () => {
            expect(logger.error).toHaveBeenCalledWith(
              expect.objectContaining({
                message: expect.stringContaining(
                  'must be one of [validate, submit]'
                )
              })
            )
          },
          { timeout: 10000 }
        )

        // Wait for message to land on DLQ after retries exhausted
        await vi.waitFor(
          async () => {
            const dlqResponse = await sqsClient.send(
              new ReceiveMessageCommand({
                QueueUrl: dlqUrl,
                WaitTimeSeconds: 0
              })
            )
            expect(dlqResponse.Messages).toHaveLength(1)

            assert(dlqResponse.Messages)
            const { Body } = dlqResponse.Messages[0]
            assert(Body)
            const dlqBody = JSON.parse(Body)
            expect(dlqBody.summaryLogId).toBe(uniqueId)
          },
          { timeout: 15000, interval: 500 }
        )

        await stopConsumerAndWait(consumer)
      }
    )
  })

  describe('transient vs permanent errors', () => {
    it(
      'deletes message and does not retry on PermanentError',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const mockValidator = vi
          .fn()
          .mockRejectedValue(new PermanentError('Summary log not found'))
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const { QueueUrl: queueUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.queueName })
        )
        const { QueueUrl: dlqUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.dlqName })
        )

        const executor = await createExecutor(sqsClient)

        const summaryLogId = toSummaryLogId(`permanent-test-${Date.now()}`)
        await executor.summaryLogsWorker.validate(summaryLogId, VERSION)

        const consumer = await createConsumer(sqsClient)

        consumer.start()

        // Wait for the permanent error to be logged
        await vi.waitFor(
          () => {
            expect(logger.error).toHaveBeenCalledWith(
              expect.objectContaining({
                message: expect.stringContaining('(permanent)')
              })
            )
          },
          { timeout: 10000 }
        )

        await stopConsumerAndWait(consumer)

        // Message should be deleted from main queue (handler returned normally)
        const mainResponse = await sqsClient.send(
          new ReceiveMessageCommand({
            QueueUrl: queueUrl,
            WaitTimeSeconds: 2
          })
        )
        expect(mainResponse.Messages ?? []).toHaveLength(0)

        // Message should NOT be on DLQ (it was handled, not failed)
        const dlqResponse = await sqsClient.send(
          new ReceiveMessageCommand({
            QueueUrl: dlqUrl,
            WaitTimeSeconds: 2
          })
        )
        expect(dlqResponse.Messages ?? []).toHaveLength(0)
      }
    )

    it(
      'retries transient errors, marks as failed on final attempt, and sends to DLQ',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const mockValidator = vi
          .fn()
          .mockRejectedValue(new Error('Database timeout'))
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        const { QueueUrl: dlqUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: sqsClient.dlqName })
        )

        const executor = await createExecutor(sqsClient)

        const summaryLogId = toSummaryLogId(`transient-test-${Date.now()}`)
        await summaryLogsRepository.insert(
          summaryLogId,
          summaryLogFactory.validating()
        )
        await executor.summaryLogsWorker.validate(summaryLogId, VERSION)

        const consumer = await createConsumer(sqsClient)

        consumer.start()

        // Wait for the message to land on the DLQ after retries exhausted
        // (maxReceiveCount=2, VisibilityTimeout=1s)
        await vi.waitFor(
          () => {
            expect(mockValidator.mock.calls.length).toBeGreaterThanOrEqual(2)
          },
          { timeout: 15000 }
        )

        // Summary log should be marked as failed on the final attempt
        const { summaryLog } = await summaryLogsRepository.findById(
          summaryLogId,
          2
        )
        expect(summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATION_FAILED)

        // Wait for message to land on DLQ. The consumer must stay alive so
        // SQS can attempt another receive where it sees receiveCount >
        // maxReceiveCount and redirects the message to the DLQ.
        await vi.waitFor(
          async () => {
            const dlqResponse = await sqsClient.send(
              new ReceiveMessageCommand({
                QueueUrl: dlqUrl,
                WaitTimeSeconds: 0
              })
            )
            expect(dlqResponse.Messages).toHaveLength(1)

            assert(dlqResponse.Messages)
            const { Body } = dlqResponse.Messages[0]
            assert(Body)
            const dlqBody = JSON.parse(Body)
            expect(dlqBody.summaryLogId).toBe(summaryLogId)
          },
          { timeout: 15000, interval: 500 }
        )

        await stopConsumerAndWait(consumer)
      }
    )
  })

  describe('visibility timeout reset', () => {
    it(
      'retries a transient error faster than the queue visibility timeout',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const mockValidator = vi
          .fn()
          .mockRejectedValue(new Error('Database timeout'))
        vi.mocked(createSummaryLogsValidator).mockReturnValue(mockValidator)

        // Create a queue with a long visibility timeout (30s) so the only
        // way the retry arrives within 10s is via terminateVisibilityTimeout.
        const longTimeoutQueueName = `epr_backend_commands_vis_${Date.now()}`
        const longTimeoutDlqName = `${longTimeoutQueueName}_dlq`

        const dlqResult = await sqsClient.send(
          new CreateQueueCommand({ QueueName: longTimeoutDlqName })
        )

        const dlqAttributes = await sqsClient.send(
          new GetQueueAttributesCommand({
            QueueUrl: dlqResult.QueueUrl,
            AttributeNames: ['QueueArn']
          })
        )
        assert(dlqAttributes.Attributes)
        const dlqArn = dlqAttributes.Attributes.QueueArn

        await sqsClient.send(
          new CreateQueueCommand({
            QueueName: longTimeoutQueueName,
            Attributes: {
              VisibilityTimeout: '30',
              RedrivePolicy: JSON.stringify({
                deadLetterTargetArn: dlqArn,
                maxReceiveCount: '3'
              })
            }
          })
        )

        const { QueueUrl: queueUrl } = await sqsClient.send(
          new GetQueueUrlCommand({ QueueName: longTimeoutQueueName })
        )

        // Send a validate command directly (not via the executor, since the
        // executor resolves the queue name from sqsClient.queueName)
        await sqsClient.send(
          new SendMessageCommand({
            QueueUrl: queueUrl,
            MessageBody: JSON.stringify({
              command: 'validate',
              summaryLogId: `vis-test-${Date.now()}`,
              version: VERSION,
              context: { traceId: 'trace-vis-test' }
            })
          })
        )

        const consumer = await createCommandQueueConsumer(
          {
            sqsClient,
            queueName: longTimeoutQueueName,
            logger,
            summaryLogsRepository,
            organisationAdministrationRepository,
            wasteBalanceService,
            summaryLogExtractor
          },
          summaryLogCommandHandlers
        )

        consumer.start()
        const startTime = Date.now()

        // Wait for the second attempt — proves the visibility timeout was
        // reset to 1s, because otherwise SQS would hold the message for 30s.
        await vi.waitFor(
          () => {
            expect(mockValidator.mock.calls.length).toBeGreaterThanOrEqual(2)
          },
          { timeout: 10000 }
        )

        const elapsed = Date.now() - startTime
        expect(elapsed).toBeLessThan(10000)

        await stopConsumerAndWait(consumer)
      }
    )
  })

  describe('graceful shutdown', () => {
    it(
      'stops polling when stop is called',
      { timeout: TEST_TIMEOUT },
      async ({ sqsClient }) => {
        const consumer = await createConsumer(sqsClient)

        consumer.start()
        expect(consumer.status.isRunning).toBe(true)

        await stopConsumerAndWait(consumer)
        expect(consumer.status.isRunning).toBe(false)
      }
    )
  })
})
