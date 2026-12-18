import * as marketInsightsRoutes from './routes/index.js'

/** The market insights routes. */
export const marketInsightsRoutesPlugin = {
  name: 'market-insights-routes',
  dependencies: [
    'ledgerRepository',
    'organisationReadRepository',
    'reportsRepository',
    'summaryLogRowStatesRepository'
  ],

  /** @param {import('#common/hapi-types.js').HapiServer} server */
  register: (server) => {
    server.route(Object.values(marketInsightsRoutes))
  }
}
