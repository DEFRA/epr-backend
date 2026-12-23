import { wasteBalanceRoutesByNaturalKey } from './routes/by-natural-key.js'
import * as wasteBalanceRoutes from './routes/index.js'

export { mongoLedgerRepositoryPlugin } from './repository/ledger-mongodb.plugin.js'
export { mongoWasteBalanceServicePlugin } from './repository/mongodb.plugin.js'

/**
 * The waste balance routes. `decemberWaste` sets when the December waste
 * window opens, inside which a waste balance may be transferred.
 */
export const wasteBalancesRoutesPlugin = {
  name: 'waste-balances-routes',
  dependencies: [
    'ledgerRepository',
    'organisationReadRepository',
    'packagingRecyclingNotesRepository',
    'summaryLogRowStatesRepository',
    'wasteBalanceService'
  ],

  /**
   * @param {import('#common/hapi-types.js').HapiServer} server
   * @param {{ decemberWaste: import('#packaging-recycling-notes/index.js').DecemberWasteWindow }} options
   */
  register: (server, { decemberWaste }) => {
    server.route([
      ...Object.values(wasteBalanceRoutes),
      ...wasteBalanceRoutesByNaturalKey({ decemberWaste })
    ])
  }
}
