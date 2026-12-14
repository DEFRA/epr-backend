import { createInMemorySummaryLogsRepository } from './inmemory.js'
import { registerDependency } from '#plugins/register-dependency.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

// Per-request instantiation for update conflict logging.
/**
 * @param {LaggingStores} [laggingStores]
 * @returns {import('@hapi/hapi').Plugin<void>}
 */
export function createInMemorySummaryLogsRepositoryPlugin(laggingStores) {
  return {
    name: 'summaryLogsRepository',
    register: (server) => {
      const factory = createInMemorySummaryLogsRepository(laggingStores)
      registerDependency(server, 'summaryLogsRepository', (request) =>
        factory(request.logger)
      )
    }
  }
}
