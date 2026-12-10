import {
  negotiateJsonApi,
  respondWithJsonApiErrors
} from '#common/helpers/json-api.js'
import { portAdapter } from '#plugins/port-adapter.js'
import { createMongoOrsIdCorrectionsRepository } from './repository/mongodb.js'
import { orsIdCorrectionGet } from './routes/get.js'
import { orsIdCorrectionCompletionPost } from './routes/completion.js'
import { orsIdCorrectionsList } from './routes/list.js'
import { orsIdCorrectionPost } from './routes/post.js'
import { orsIdCorrectionPreviewPost } from './routes/preview.js'

/** @import { HapiServer } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */

/** The MongoDB adapter for the ORS ID corrections repository. */
export const orsIdCorrectionsRepositoryPlugin = portAdapter({
  provides: 'orsIdCorrectionsRepository',
  needs: ['mongodb'],
  build: async (_options, { mongodb }) => {
    const createRepository =
      await createMongoOrsIdCorrectionsRepository(mongodb)
    return ({ logger }) => createRepository(logger)
  }
})

/** The ORS ID corrections module's routes, which answer in JSON:API. */
export const orsIdCorrectionsRoutesPlugin = {
  name: 'ors-id-corrections-routes',
  dependencies: ['orsIdCorrectionsRepository'],
  /**
   * @param {HapiServer} server
   * @param {{ regAccredApi: RegAccredApiConfig }} options
   */
  register: (server, { regAccredApi }) => {
    server.ext('onPreAuth', negotiateJsonApi, { sandbox: 'plugin' })
    server.ext('onPreResponse', respondWithJsonApiErrors, {
      sandbox: 'plugin'
    })
    server.route([
      orsIdCorrectionsList,
      orsIdCorrectionPost({ regAccredApi }),
      orsIdCorrectionGet,
      orsIdCorrectionPreviewPost({ regAccredApi }),
      orsIdCorrectionCompletionPost({ regAccredApi })
    ])
  }
}
