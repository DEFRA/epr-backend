import { createInMemoryReportsRepository } from './inmemory.js'
import { registerDependency } from '#plugins/register-dependency.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * @param {Map<string, Object>} [initialReports]
 * @param {LaggingStores} [laggingStores]
 * @returns {import('@hapi/hapi').Plugin<void>}
 */
export function createInMemoryReportsRepositoryPlugin(
  initialReports,
  laggingStores
) {
  const factory = createInMemoryReportsRepository(initialReports, laggingStores)
  const repository = factory()

  return {
    name: 'reportsRepository',
    register: (server) => {
      registerDependency(server, 'reportsRepository', () => repository)
    }
  }
}
