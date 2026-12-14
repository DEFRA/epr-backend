import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemorySystemLogsRepository } from './inmemory.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/** @param {LaggingStores} [laggingStores] */
export function createInMemorySystemLogsRepositoryPlugin(laggingStores) {
  const createRepository = createInMemorySystemLogsRepository(laggingStores)

  return portAdapter({
    provides: 'systemLogsRepository',
    needs: [],
    build:
      () =>
      ({ logger }) =>
        createRepository(logger)
  })
}
