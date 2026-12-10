import { incompleteLoadsChecks } from './routes/check.js'

/** @import { HapiServer } from '#common/hapi-types.js' */

/** The incomplete loads module's routes. */
export const incompleteLoadsRoutesPlugin = {
  name: 'incomplete-loads-routes',
  dependencies: ['ledgerRepository', 'organisationReadRepository'],
  /** @param {HapiServer} server */
  register: (server) => {
    server.route(incompleteLoadsChecks)
  }
}
