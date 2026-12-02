import { portAdapter } from '#plugins/port-adapter.js'
import { createMongoOverseasSiteInvestigationFlagsRepository } from './repository/mongodb.js'
import {
  negotiateJsonApi,
  respondWithJsonApiErrors
} from '#common/json-api/json-api.js'
import { overseasSiteInvestigationFlagDelete } from './routes/delete.js'
import { overseasSiteInvestigationFlagsList } from './routes/list.js'
import { overseasSiteInvestigationFlagPost } from './routes/post.js'

/** The MongoDB adapter for the overseas site investigation flags repository. */
export const overseasSiteInvestigationFlagsRepositoryPlugin = portAdapter({
  provides: 'overseasSiteInvestigationFlagsRepository',
  needs: ['mongodb'],
  build: async (_options, { mongodb }) => {
    const createRepository =
      await createMongoOverseasSiteInvestigationFlagsRepository(mongodb)
    return ({ logger }) => createRepository(logger)
  }
})

/** The overseas site investigation flags module's routes, which answer in JSON:API. */
export const overseasSiteInvestigationFlagsRoutesPlugin = {
  name: 'overseas-site-investigation-flags-routes',
  dependencies: ['overseasSiteInvestigationFlagsRepository'],
  /** @param {import('#common/hapi-types.js').HapiServer} server */
  register: (server) => {
    server.ext('onPreAuth', negotiateJsonApi, { sandbox: 'plugin' })
    server.ext('onPreResponse', respondWithJsonApiErrors, {
      sandbox: 'plugin'
    })
    server.route([
      overseasSiteInvestigationFlagsList,
      overseasSiteInvestigationFlagPost,
      overseasSiteInvestigationFlagDelete
    ])
  }
}
