import { portAdapter } from '#plugins/port-adapter.js'
import { createMongoOverseasSiteMatchDecisionsRepository } from './repository/mongodb.js'
import { overseasSiteMatchDecisionDelete } from './routes/delete.js'
import { overseasSiteMatchDecisionGet } from './routes/get.js'
import {
  negotiateJsonApi,
  respondWithJsonApiErrors
} from '#common/helpers/json-api.js'
import { overseasSiteMatchDecisionsList } from './routes/list.js'
import { orsIdCorrectionPost } from './routes/apply.js'
import { orsIdCorrectionPreviewPost } from './routes/preview.js'
import { overseasSiteMatchDecisionPatch } from './routes/patch.js'
import { overseasSiteMatchDecisionPost } from './routes/post.js'

/** The MongoDB adapter for the overseas site match decisions repository. */
export const overseasSiteMatchDecisionsRepositoryPlugin = portAdapter({
  provides: 'overseasSiteMatchDecisionsRepository',
  needs: ['mongodb'],
  build: async (_options, { mongodb }) => {
    const createRepository =
      await createMongoOverseasSiteMatchDecisionsRepository(mongodb)
    return ({ logger }) => createRepository(logger)
  }
})

/** The overseas site match decisions module's routes, which answer in JSON:API. */
export const overseasSiteMatchDecisionsRoutesPlugin = {
  name: 'overseas-site-match-decisions-routes',
  dependencies: [
    'organisationReadRepository',
    'overseasSiteMatchDecisionsRepository'
  ],
  /**
   * @param {import('#common/hapi-types.js').HapiServer} server
   * @param {{ regAccredApi: import('#common/helpers/reg-accred-api.js').RegAccredApiConfig }} options
   */
  register: (server, { regAccredApi }) => {
    server.ext('onPreAuth', negotiateJsonApi, { sandbox: 'plugin' })
    server.ext('onPreResponse', respondWithJsonApiErrors, {
      sandbox: 'plugin'
    })
    server.route([
      overseasSiteMatchDecisionsList,
      overseasSiteMatchDecisionPost,
      overseasSiteMatchDecisionGet,
      overseasSiteMatchDecisionPatch,
      overseasSiteMatchDecisionDelete,
      orsIdCorrectionPost({ regAccredApi }),
      orsIdCorrectionPreviewPost({ regAccredApi })
    ])
  }
}
