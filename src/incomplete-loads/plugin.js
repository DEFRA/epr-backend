import {
  negotiateJsonApi,
  respondWithJsonApiErrors
} from '#common/helpers/json-api.js'
import { incompleteLoadsChecks } from './routes/check.js'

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
    server.ext('onPreAuth', negotiateJsonApi, { sandbox: 'plugin' })
    server.ext('onPreResponse', respondWithJsonApiErrors, { sandbox: 'plugin' })
    server.route(incompleteLoadsChecks)
  }
}
