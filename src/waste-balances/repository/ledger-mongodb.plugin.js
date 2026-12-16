import { createMongoLedgerRepository } from './ledger-mongodb.js'
import { registerDependency } from '#plugins/register-dependency.js'

/**
 * @typedef {Object} MongoLedgerRepositoryPluginOptions
 * @property {import('#common/helpers/polling/read-at-minimum-version.js').ConsistencyBudget} [eventualConsistency] - how long a read waits for an event to reach the secondary
 */

export const mongoLedgerRepositoryPlugin = {
  name: 'ledgerRepository',
  version: '1.0.0',
  dependencies: ['mongodb'],

  /** @param {MongoLedgerRepositoryPluginOptions} [options] */
  register: async (server, options = {}) => {
    const ledgerFactory = await createMongoLedgerRepository(
      server.db,
      options.eventualConsistency
    )
    const ledgerRepository = ledgerFactory()

    registerDependency(server, 'ledgerRepository', () => ledgerRepository)
  }
}
