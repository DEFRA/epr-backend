import Hapi from '@hapi/hapi'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { createMockSqsClient } from '#test/mock-sqs-client.js'
import { commandQueueConsumerPlugin } from './queue-consumer.plugin.js'

/** @import { Consumer } from 'sqs-consumer' */

vi.mock('#common/helpers/sqs/sqs-client.js')
vi.mock('#summary-logs/application/extractor.js')
vi.mock(import('#reports/index.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  createOnSummaryLogUploaded: vi.fn()
}))
vi.mock('./consumer.js')
vi.mock('#summary-logs/application/summary-log-commands.js', () => ({
  summaryLogCommandHandlers: [{ command: 'summary-log-sentinel' }]
}))
vi.mock('#overseas-sites/plugin.js', async (importOriginal) => ({
  ...(await importOriginal()),
  orsImportCommandHandlers: [{ command: 'ors-import-sentinel' }]
}))

const { createSqsClient } = await import('#common/helpers/sqs/sqs-client.js')
const { createSummaryLogExtractor } =
  await import('#summary-logs/application/extractor.js')
const { createOnSummaryLogUploaded } = await import('#reports/index.js')
const { createCommandQueueConsumer } = await import('./consumer.js')

describe('commandQueueConsumerPlugin', () => {
  let server
  let config
  let mockSqsClient
  let mockConsumer

  beforeEach(() => {
    server = {
      logger: {
        info: vi.fn(),
        error: vi.fn()
      },
      events: {
        on: vi.fn()
      },
      dependency: vi.fn(),
      app: {
        summaryLogsRepository: { name: 'summaryLogsRepository' },
        organisationAdministrationRepository: {
          name: 'organisationAdministrationRepository'
        },
        organisationReadRepository: { name: 'organisationReadRepository' },
        wasteBalanceService: { name: 'wasteBalanceService' },
        uploadsRepository: { name: 'uploadsRepository' },
        reportsRepository: { name: 'reportsRepository' },
        systemLogsRepository: { name: 'systemLogsRepository' },
        overseasSitesRepository: { name: 'overseasSitesRepository' },
        orsImportsRepository: { name: 'orsImportsRepository' }
      }
    }

    config = {
      get: vi.fn((key) => {
        const values = {
          awsRegion: 'eu-west-2',
          'commandQueue.endpoint': 'http://localhost:4566',
          'commandQueue.queueName': 'test-queue'
        }
        return values[key]
      })
    }

    mockSqsClient = createMockSqsClient()
    mockConsumer = { start: vi.fn(), stop: vi.fn() }

    vi.mocked(createSqsClient).mockReturnValue(mockSqsClient)
    vi.mocked(createSummaryLogExtractor).mockReturnValue({ extract: vi.fn() })
    vi.mocked(createOnSummaryLogUploaded).mockReturnValue(vi.fn())
    vi.mocked(createCommandQueueConsumer).mockResolvedValue(
      /** @type {Consumer} */ (/** @type {unknown} */ (mockConsumer))
    )
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  it('has correct plugin metadata', () => {
    expect(commandQueueConsumerPlugin.name).toBe('command-queue-consumer')
    expect(commandQueueConsumerPlugin.version).toBe('1.0.0')
  })

  describe('startup', () => {
    const providers = [
      'summaryLogsRepository',
      'organisationsRepository',
      'organisationReadRepository',
      'wasteBalanceService',
      'uploadsRepository',
      'reportsRepository',
      'systemLogsRepository',
      'overseasSitesRepository',
      'orsImportsRepository'
    ]

    const stubRepositoryPlugin = (name) => ({
      name,
      register: (/** @type {import('@hapi/hapi').Server} */ srv) => {
        srv.app[name] = {}
      }
    })

    /** @param {string[]} registered */
    const serverWith = async (registered) => {
      const hapiServer = Hapi.server()
      await hapiServer.register(registered.map(stubRepositoryPlugin))
      await hapiServer.register(
        /** @type {any} */ ({
          plugin: commandQueueConsumerPlugin,
          options: { config }
        })
      )
      return hapiServer
    }

    it('initialises when summaryLogRowStatesRepository is not registered', async () => {
      const hapiServer = await serverWith(providers)

      await expect(hapiServer.initialize()).resolves.toBeUndefined()
    })

    it('declares exactly these dependencies', () => {
      expect(commandQueueConsumerPlugin.dependencies).toEqual(providers)
    })

    it.each(providers)('refuses to initialise without %s', async (missing) => {
      const hapiServer = await serverWith(
        providers.filter((name) => name !== missing)
      )

      await expect(hapiServer.initialize()).rejects.toThrow(missing)
    })
  })

  describe('plugin registration', () => {
    it('creates SQS client with correct config', async () => {
      await commandQueueConsumerPlugin.register(server, { config })

      expect(createSqsClient).toHaveBeenCalledWith({
        region: 'eu-west-2',
        endpoint: 'http://localhost:4566'
      })
    })

    it('creates summary log extractor when the server starts', async () => {
      await commandQueueConsumerPlugin.register(server, { config })

      const startHandler = server.events.on.mock.calls.find(
        (call) => call[0] === 'start'
      )[1]
      await startHandler()

      expect(createSummaryLogExtractor).toHaveBeenCalledWith({
        uploadsRepository: expect.any(Object)
      })
    })

    it('registers start event handler', async () => {
      await commandQueueConsumerPlugin.register(server, { config })

      expect(server.events.on).toHaveBeenCalledWith(
        'start',
        expect.any(Function)
      )
    })

    it('registers stop event handler', async () => {
      await commandQueueConsumerPlugin.register(server, { config })

      expect(server.events.on).toHaveBeenCalledWith(
        'stop',
        expect.any(Function)
      )
    })
  })

  describe('server start event', () => {
    it('creates the consumer with the summary log and ORS import handlers', async () => {
      await commandQueueConsumerPlugin.register(server, { config })

      const startHandler = server.events.on.mock.calls.find(
        (call) => call[0] === 'start'
      )[1]
      await startHandler()

      expect(createCommandQueueConsumer).toHaveBeenCalledWith(
        {
          sqsClient: mockSqsClient,
          queueName: 'test-queue',
          logger: server.logger,
          summaryLogsRepository: server.app.summaryLogsRepository,
          organisationReadRepository: server.app.organisationReadRepository,
          wasteBalanceService: server.app.wasteBalanceService,
          reportsService: expect.objectContaining({
            hasReportSubmittedSince: expect.any(Function),
            findPeriodicReport: expect.any(Function)
          }),
          summaryLogExtractor: expect.any(Object),
          onSummaryLogUploaded: expect.any(Function),
          orsImportsRepository: server.app.orsImportsRepository,
          overseasSitesRepository: server.app.overseasSitesRepository,
          organisationAdministrationRepository:
            server.app.organisationAdministrationRepository,
          uploadsRepository: server.app.uploadsRepository,
          systemLogsRepository: server.app.systemLogsRepository
        },
        [
          { command: 'summary-log-sentinel' },
          { command: 'ors-import-sentinel' }
        ]
      )
      expect(server.logger.info).toHaveBeenCalledWith({
        message: 'Starting SQS command queue consumer for queue: test-queue',
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.START_SUCCESS
        }
      })
      expect(mockConsumer.start).toHaveBeenCalled()
    })
  })

  describe('server stop event', () => {
    it('stops consumer and destroys SQS client', async () => {
      await commandQueueConsumerPlugin.register(server, { config })

      // Start first to create consumer
      const startHandler = server.events.on.mock.calls.find(
        (call) => call[0] === 'start'
      )[1]
      await startHandler()

      const stopHandler = server.events.on.mock.calls.find(
        (call) => call[0] === 'stop'
      )[1]
      await stopHandler()

      expect(server.logger.info).toHaveBeenCalledWith({
        message: 'Stopping SQS command queue consumer',
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.CONNECTION_CLOSING
        }
      })
      expect(mockConsumer.stop).toHaveBeenCalled()
      expect(mockSqsClient.destroy).toHaveBeenCalled()
      expect(server.logger.info).toHaveBeenCalledWith({
        message: 'SQS command queue consumer stopped',
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.CONNECTION_CLOSING_SUCCESS
        }
      })
    })

    it('handles stop when consumer was never started', async () => {
      await commandQueueConsumerPlugin.register(server, { config })

      const stopHandler = server.events.on.mock.calls.find(
        (call) => call[0] === 'stop'
      )[1]
      await stopHandler()

      expect(mockConsumer.stop).not.toHaveBeenCalled()
      expect(mockSqsClient.destroy).toHaveBeenCalled()
    })
  })
})
