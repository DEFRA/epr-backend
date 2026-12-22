import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemoryPrnLedgerCheckpointsRepository } from './inmemory.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * The in-memory adapter for the PRN ledger checkpoints repository, which the
 * test server registers.
 *
 * @param {LaggingStores} [laggingStores]
 */
export const createInMemoryPrnLedgerCheckpointsRepositoryPlugin = (
  laggingStores
) => {
  const factory = createInMemoryPrnLedgerCheckpointsRepository(laggingStores)

  return portAdapter({
    provides: 'prnLedgerCheckpointsRepository',
    needs: [],
    build: () => () => factory()
  })
}
