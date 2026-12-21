import { wasteBalanceRoutesByNaturalKey } from './routes/by-natural-key.js'
import * as wasteBalanceRoutes from './routes/index.js'

export { mongoLedgerRepositoryPlugin } from './repository/ledger-mongodb.plugin.js'
export { mongoWasteBalanceServicePlugin } from './repository/mongodb.plugin.js'

/** The waste balance routes. */
export const wasteBalancesRoutesPlugin = {
  name: 'waste-balances-routes',
  dependencies: [
    'ledgerRepository',
    'organisationReadRepository',
    'packagingRecyclingNotesRepository',
    'summaryLogRowStatesRepository',
    'wasteBalanceService'
  ],

  /** @param {import('#common/hapi-types.js').HapiServer} server */
  register: (server) => {
    server.route([
      ...Object.values(wasteBalanceRoutes),
      ...wasteBalanceRoutesByNaturalKey
    ])
  }
}
