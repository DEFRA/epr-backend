import Hapi from '@hapi/hapi'
import { vi } from 'vitest'

import { mockSqsCommandExecutorPlugin } from '#adapters/sqs-command-executor/mock.plugin.js'
import { mockDlqAdminPlugin } from '#plugins/dlq-admin.mock.plugin.js'
import { LOGGING_EVENT_ACTIONS } from '#common/enums/event.js'
import { failAction } from '#common/helpers/fail-action.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { registerDependency } from '#plugins/register-dependency.js'
import { serverPlugins } from '#plugins/server-plugins.js'
import { getConfig } from '#root/config.js'

import { createInMemoryPublicRegisterRepositoryPlugin } from '#public-register/test-support.js'
import { createInMemoryUploadsRepositoryPlugin } from '#adapters/repositories/uploads/inmemory.plugin.js'
import { createInMemoryNonProdDataResetPlugin } from '#non-prod-data-reset/inmemory.plugin.js'
import {
  createInMemoryOrsImportsRepositoryPlugin,
  createInMemoryOverseasSitesRepositoryPlugin
} from '#overseas-sites/test-support.js'
import { createInMemoryOverseasSiteMatchDecisionsRepositoryPlugin } from '#overseas-site-match-decisions/test-support.js'
import {
  createInMemoryExternalAccreditationsRepositoryPlugin,
  createInMemoryOrganisationReadRepositoryPlugin
} from '#organisation-read-model/test-support.js'
import {
  createInMemoryPackagingRecyclingNotesRepositoryPlugin,
  createInMemoryPrnLedgerCheckpointsRepositoryPlugin
} from '#packaging-recycling-notes/test-support.js'
import { createInMemoryReportsRepositoryPlugin } from '#reports/test-support.js'
import { createInMemoryRegistrationAccreditationAdminRepositoryPlugin } from '#registration-accreditation-admin/test-support.js'
import { prnEventsPlugin } from '#packaging-recycling-notes/plugin.js'
import {
  createInMemoryFormsFileUploadsRepositoryPlugin,
  createInMemoryFormSubmissionsRepositoryPlugin
} from '#forms-submission-data/test-support.js'
import { createInMemoryOrganisationsRepositoryPlugin } from '#repositories/organisations/inmemory.plugin.js'
import { createInMemorySummaryLogsRepositoryPlugin } from '#summary-logs/test-support.js'
import { createInMemorySystemLogsRepositoryPlugin } from '#system-logs/test-support.js'
import {
  createInMemoryLedgerRepositoryPlugin,
  createInMemoryWasteBalanceServicePlugin
} from '#waste-balances/test-support.js'
import { createInMemorySummaryLogRowStatesRepositoryPlugin } from '#waste-records/test-support.js'

/** @import { Lifecycle, Plugin } from '@hapi/hapi' */
/** @import { Db } from 'mongodb' */
/** @import { ServerApp } from '#common/hapi-types.js' */
/** @import { LogMethod } from '#common/helpers/logging/logger.js' */
/** @import { Mock } from 'vitest' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * @typedef {import('#common/hapi-types.js').HapiServer & {
 *   loggerMocks: {
 *     info: Mock<LogMethod>
 *     error: Mock<LogMethod>
 *     warn: Mock<LogMethod>
 *   }
 *   laggingStores: LaggingStores
 * }} TestServer
 */

/**
 * @typedef {{
 *   config?: Record<string, any>
 *   laggingStores?: LaggingStores
 *   db?: Db
 *   repositories?: object
 *   workers?: object
 *   dlqService?: import('#plugins/dlq-admin.js').DlqService
 * }} CreateTestServerOptions
 */

/**
 * Resolves a repository override for a request: a factory is called with the
 * request's logger, an instance is returned as it is.
 *
 * @param {Function|Object} repositoryOrFactory - Repository instance OR factory function
 * @returns {(request: {logger: import('#common/hapi-types.js').TypedLogger}) => any}
 */
const resolveOverride = (repositoryOrFactory) => (request) =>
  typeof repositoryOrFactory === 'function'
    ? repositoryOrFactory(request.logger)
    : repositoryOrFactory

/**
 * Creates a plugin that wraps a repository for request access.
 * Supports both factory functions (per-request instantiation) and direct instances.
 *
 * @param {keyof ServerApp} name - Repository name
 * @param {Function|Object} repositoryOrFactory - Repository instance OR factory function
 * @returns {import('@hapi/hapi').Plugin<void>}
 */
function createRepositoryPlugin(name, repositoryOrFactory) {
  return {
    name,
    register: (server) => {
      registerDependency(server, name, resolveOverride(repositoryOrFactory))
    }
  }
}

/**
 * Serves one organisations store through both of its ports, so a test that
 * seeds organisations through one port reads them through the other.
 *
 * @param {Function|Object} repositoryOrFactory - Repository instance OR factory function
 * @returns {import('@hapi/hapi').Plugin<void>}
 */
function createOrganisationsRepositoryPlugin(repositoryOrFactory) {
  return {
    name: 'organisationsRepository',
    register: (server) => {
      registerDependency(
        server,
        'organisationAdministrationRepository',
        resolveOverride(repositoryOrFactory)
      )
      registerDependency(
        server,
        'organisationLinkingRepository',
        resolveOverride(repositoryOrFactory)
      )
    }
  }
}

/**
 * Decorates `server` and `request` with a real Mongo `Db`, for route tests that
 * exercise raw `request.db` access instead of a repository.
 *
 * @param {Db} db
 * @returns {Plugin<void>}
 */
const createDbPlugin = (db) => ({
  name: 'test-db',
  register: (server) => {
    server.decorate('server', 'db', db)
    server.decorate('request', 'db', db)
  }
})

/**
 * @typedef {{
 *   name: keyof ServerApp,
 *   createDefault: Function,
 *   createOverride?: (repositoryOrFactory: Function|Object) => import('@hapi/hapi').Plugin<void>
 * }} RepositoryConfig
 */

/**
 * The tonnage query has no in-memory adapter, so a test that reads it passes a
 * real one through `repositories`. Without one, the query rejects.
 *
 * @returns {import('@hapi/hapi').Plugin<void>}
 */
const createMissingTonnageQueryPlugin = () =>
  createRepositoryPlugin('tonnageQuery', {
    findRegistrationTonnages: async () => {
      throw new Error(
        'The test server has no in-memory tonnage query. Pass one in repositories.tonnageQuery.'
      )
    }
  })

/**
 * The default repositories that lag their writes.
 *
 * @param {LaggingStores} laggingStores - the test's lagging stores, which these
 *   repositories join
 * @returns {RepositoryConfig[]}
 */
const laggingRepositoryConfigs = (laggingStores) => [
  {
    name: 'organisationAdministrationRepository',
    createDefault: () =>
      createInMemoryOrganisationsRepositoryPlugin([], laggingStores),
    createOverride: createOrganisationsRepositoryPlugin
  },
  {
    name: 'summaryLogsRepository',
    createDefault: () =>
      createInMemorySummaryLogsRepositoryPlugin(laggingStores)
  },
  {
    name: 'systemLogsRepository',
    createDefault: () => createInMemorySystemLogsRepositoryPlugin(laggingStores)
  },
  {
    name: 'overseasSitesRepository',
    createDefault: () =>
      createInMemoryOverseasSitesRepositoryPlugin([], laggingStores)
  },
  {
    name: 'orsImportsRepository',
    createDefault: () => createInMemoryOrsImportsRepositoryPlugin(laggingStores)
  },
  {
    name: 'reportsRepository',
    createDefault: () =>
      createInMemoryReportsRepositoryPlugin(undefined, laggingStores)
  },
  {
    name: 'summaryLogRowStatesRepository',
    createDefault: () =>
      createInMemorySummaryLogRowStatesRepositoryPlugin(laggingStores)
  },
  {
    name: 'packagingRecyclingNotesRepository',
    createDefault: () =>
      createInMemoryPackagingRecyclingNotesRepositoryPlugin([], laggingStores)
  },
  {
    name: 'ledgerRepository',
    createDefault: () => createInMemoryLedgerRepositoryPlugin(laggingStores)
  }
]

/** @type {RepositoryConfig[]} */
const repositoryConfigs = [
  {
    name: 'registrationAccreditationAdminRepository',
    createDefault: createInMemoryRegistrationAccreditationAdminRepositoryPlugin
  },
  {
    name: 'formSubmissionsRepository',
    createDefault: createInMemoryFormSubmissionsRepositoryPlugin
  },
  {
    name: 'formsFileUploadsRepository',
    createDefault: createInMemoryFormsFileUploadsRepositoryPlugin
  },
  {
    name: 'wasteBalanceService',
    createDefault: createInMemoryWasteBalanceServicePlugin
  },
  {
    name: 'uploadsRepository',
    createDefault: createInMemoryUploadsRepositoryPlugin
  },
  {
    name: 'publicRegisterRepository',
    createDefault: createInMemoryPublicRegisterRepositoryPlugin
  },
  {
    name: 'overseasSiteMatchDecisionsRepository',
    createDefault: createInMemoryOverseasSiteMatchDecisionsRepositoryPlugin
  },
  {
    name: 'organisationReadRepository',
    createDefault: createInMemoryOrganisationReadRepositoryPlugin
  },
  {
    name: 'prnLedgerCheckpointsRepository',
    createDefault: createInMemoryPrnLedgerCheckpointsRepositoryPlugin
  },
  {
    name: 'tonnageQuery',
    createDefault: createMissingTonnageQueryPlugin
  }
]

/** @type {RepositoryConfig[]} */
const devEndpointsRepositoryConfigs = [
  {
    name: 'nonProdDataReset',
    createDefault: createInMemoryNonProdDataResetPlugin
  },
  {
    name: 'externalAccreditationsRepository',
    createDefault: createInMemoryExternalAccreditationsRepositoryPlugin
  }
]

/**
 * Builds repository plugins from config, applying any overrides.
 * @param {RepositoryConfig[]} configs - Repository configurations
 * @param {Partial<Record<keyof ServerApp, Function|Object>>} repoOverrides - Repository overrides keyed by name
 * @returns {import('@hapi/hapi').Plugin<void>[]}
 */
function buildRepositoryPlugins(configs, repoOverrides) {
  return configs.map(({ name, createDefault, createOverride }) => {
    if (!repoOverrides[name]) {
      return createDefault()
    }
    return createOverride
      ? createOverride(repoOverrides[name])
      : createRepositoryPlugin(name, repoOverrides[name])
  })
}

/**
 * Creates a Hapi server with test configuration.
 * @param {import('convict').Config<Record<string, any>>} config
 * @returns {import('@hapi/hapi').Server}
 */
function createHapiServer(config) {
  return Hapi.server({
    host: config.get('host'),
    port: config.get('port'),
    debug: config.get('debug'),
    routes: {
      validate: {
        options: { abortEarly: false },
        failAction: /** @type {Lifecycle.FailAction} */ (
          /** @type {unknown} */ (failAction)
        )
      },
      security: {
        hsts: { maxAge: 31536000, includeSubDomains: true, preload: false },
        xss: /** @type {'enabled'} */ ('enabled'),
        noSniff: true,
        xframe: /** @type {true} */ (true)
      }
    },
    router: { stripTrailingSlash: true }
  })
}

/**
 * Turns a response schema violation into a 500, so a route test whose
 * response breaks its schema fails.
 *
 * @param {{ event?: { action?: string, reason?: string } }} [log]
 */
const failOnResponseSchemaViolation = (log) => {
  if (log?.event?.action === LOGGING_EVENT_ACTIONS.RESPONSE_SCHEMA_VIOLATION) {
    throw new Error(`Response schema violation: ${log.event.reason}`)
  }
}

/**
 * Attaches logger mocks to the test server for assertion in tests.
 * Spies both the singleton `server.logger` (eagerly, so onRequest-time logs
 * from earlier-registered extensions are captured) and per-request
 * `request.logger` (via onRequest extension).
 * @param {TestServer} testServer
 */
function attachLoggerMocks(testServer) {
  testServer.loggerMocks = {
    info: /** @type {Mock<LogMethod>} */ (vi.fn()),
    error: /** @type {Mock<LogMethod>} */ (
      vi.fn(failOnResponseSchemaViolation)
    ),
    warn: /** @type {Mock<LogMethod>} */ (vi.fn())
  }

  vi.spyOn(testServer.logger, 'info').mockImplementation(
    testServer.loggerMocks.info
  )
  vi.spyOn(testServer.logger, 'error').mockImplementation(
    testServer.loggerMocks.error
  )
  vi.spyOn(testServer.logger, 'warn').mockImplementation(
    testServer.loggerMocks.warn
  )

  testServer.ext('onRequest', (request, h) => {
    vi.spyOn(request.logger, 'info').mockImplementation(
      /** @type {(...args: unknown[]) => void} */ (testServer.loggerMocks.info)
    )
    vi.spyOn(request.logger, 'error').mockImplementation(
      /** @type {(...args: unknown[]) => void} */ (testServer.loggerMocks.error)
    )
    vi.spyOn(request.logger, 'warn').mockImplementation(
      /** @type {(...args: unknown[]) => void} */ (testServer.loggerMocks.warn)
    )
    return h.continue
  })
}

/**
 * Creates a test server with in-memory repositories.
 * Accepts optional overrides for repositories and workers. Its default lagging
 * repositories join the server's `laggingStores`, which a test releases to let
 * time pass between requests. A test that overrides a lagging repository
 * passes the lagging stores it made that repository in.
 *
 * @param {CreateTestServerOptions} [options]
 * @returns {Promise<TestServer>}
 */
export async function createTestServer(options = {}) {
  const config = getConfig(options.config ?? {})
  const laggingStores = options.laggingStores ?? createLaggingStores()
  const server = createHapiServer(config)

  server.decorate('request', 'config', () => config, { apply: true })

  const infrastructure = [
    ...buildRepositoryPlugins(
      [...laggingRepositoryConfigs(laggingStores), ...repositoryConfigs],
      options.repositories ?? {}
    ),
    ...buildRepositoryPlugins(
      config.get('featureFlags.devEndpoints')
        ? devEndpointsRepositoryConfigs
        : [],
      options.repositories ?? {}
    ),
    prnEventsPlugin,
    { plugin: mockSqsCommandExecutorPlugin, options: options.workers },
    {
      plugin: mockDlqAdminPlugin,
      options: { dlqService: options.dlqService }
    },
    ...(options.db ? [createDbPlugin(options.db)] : [])
  ]

  await server.register(serverPlugins(config, infrastructure))
  await server.initialize()

  /** @type {TestServer} */
  const testServer = /** @type {*} */ (server)
  attachLoggerMocks(testServer)
  testServer.laggingStores = laggingStores

  return testServer
}
