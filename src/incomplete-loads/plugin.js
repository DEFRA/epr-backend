import { respondWithJsonApiErrors } from '#common/helpers/json-api.js'
import { incompleteLoadsChecks } from './routes/check.js'
import { incompleteLoadsCsvs } from './routes/records-csv.js'

/** @import { HapiServer } from '#common/hapi-types.js' */

export const incompleteLoadsRoutesPlugin = {
  name: 'incomplete-loads-routes',
  dependencies: [
    'ledgerRepository',
    'organisationReadRepository',
    'summaryLogRowStatesRepository'
  ],
  /** @param {HapiServer} server */
  register: (server) => {
    server.ext('onPreResponse', respondWithJsonApiErrors, { sandbox: 'plugin' })
    server.route([...incompleteLoadsChecks, ...incompleteLoadsCsvs])
  }
}
