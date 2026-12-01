import { portAdapter } from '#plugins/port-adapter.js'
import { createMongoOverseasSiteDecisionsRepository } from './repository/mongodb.js'
import { overseasSiteDecisionDelete } from './routes/delete.js'
import { overseasSiteDecisionGet } from './routes/get.js'
import { respondWithJsonApiErrors } from './routes/json-api.js'
import { overseasSiteDecisionsList } from './routes/list.js'
import { overseasSiteDecisionPut } from './routes/put.js'

/** The MongoDB adapter for the overseas site decisions repository. */
export const overseasSiteDecisionsRepositoryPlugin = portAdapter({
  provides: 'overseasSiteDecisionsRepository',
  needs: ['mongodb'],
  build: async (_options, { mongodb }) => {
    const createRepository =
      await createMongoOverseasSiteDecisionsRepository(mongodb)
    return ({ logger }) => createRepository(logger)
  }
})

/** The overseas site decisions module's routes, which answer in JSON:API. */
export const overseasSiteDecisionsRoutesPlugin = {
  name: 'overseas-site-decisions-routes',
  dependencies: ['overseasSiteDecisionsRepository'],
  /** @param {import('#common/hapi-types.js').HapiServer} server */
  register: (server) => {
    server.ext('onPreResponse', respondWithJsonApiErrors, {
      sandbox: 'plugin'
    })
    server.route([
      overseasSiteDecisionsList,
      overseasSiteDecisionGet,
      overseasSiteDecisionPut,
      overseasSiteDecisionDelete
    ])
  }
}
