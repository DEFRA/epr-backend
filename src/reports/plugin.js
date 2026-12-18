import { reportRoutesByNaturalKey } from './routes/by-natural-key.js'
import * as reportsRoutes from './routes/index.js'

export { mongoReportsRepositoryPlugin } from './repository/mongodb.plugin.js'

/** The reports routes. */
export const reportsRoutesPlugin = {
  name: 'reports-routes',
  dependencies: [
    'organisationReadRepository',
    'packagingRecyclingNotesRepository',
    'reportsRepository',
    'summaryLogRowStatesRepository',
    'summaryLogsRepository',
    'systemLogsRepository'
  ],

  /** @param {import('#common/hapi-types.js').HapiServer} server */
  register: (server) => {
    server.route([...Object.values(reportsRoutes), ...reportRoutesByNaturalKey])
  }
}
