import { createInMemorySummaryLogsRepository } from './inmemory.js'
import { registerDependency } from '#plugins/register-dependency.js'

/** @import { Replication } from '#common/helpers/lagging-store.js' */

// Per-request instantiation for update conflict logging.
/**
 * @param {Replication} [replication]
 * @returns {import('@hapi/hapi').Plugin<void>}
 */
export function createInMemorySummaryLogsRepositoryPlugin(replication) {
  return {
    name: 'summaryLogsRepository',
    register: (server) => {
      const factory = createInMemorySummaryLogsRepository(replication)
      registerDependency(server, 'summaryLogsRepository', (request) =>
        factory(request.logger)
      )
    }
  }
}
