import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemorySystemLogsRepository } from './inmemory.js'

/** @import { Replication } from '#common/helpers/lagging-store.js' */

/** @param {Replication} [replication] */
export function createInMemorySystemLogsRepositoryPlugin(replication) {
  const createRepository = createInMemorySystemLogsRepository(replication)

  return portAdapter({
    provides: 'systemLogsRepository',
    needs: [],
    build:
      () =>
      ({ logger }) =>
        createRepository(logger)
  })
}
