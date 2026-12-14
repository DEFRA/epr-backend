import { incompleteLoadsChecks } from './routes/check.js'
import { incompleteLoadsRecords } from './routes/records.js'

/** @import { HapiServer } from '#common/hapi-types.js' */

/** The incomplete loads module's routes. */
export const incompleteLoadsRoutesPlugin = {
  name: 'incomplete-loads-routes',
  dependencies: [
    'ledgerRepository',
    'organisationReadRepository',
    'summaryLogRowStatesRepository'
  ],
  /** @param {HapiServer} server */
  register: (server) => {
    server.route([...incompleteLoadsChecks, ...incompleteLoadsRecords])
  }
}
