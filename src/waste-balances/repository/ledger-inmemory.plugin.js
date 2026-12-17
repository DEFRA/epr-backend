import { createInMemoryLedgerRepository } from './ledger-inmemory.js'
import { registerDependency } from '#plugins/register-dependency.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * The in-memory adapter for the ledger repository, which the test server
 * registers.
 *
 * @param {LaggingStores} [laggingStores]
 */
export function createInMemoryLedgerRepositoryPlugin(laggingStores) {
  return {
    name: 'ledgerRepository',
    register: (server) => {
      const ledgerRepository = createInMemoryLedgerRepository(
        [],
        laggingStores
      )()
      registerDependency(server, 'ledgerRepository', () => ledgerRepository)
    }
  }
}
