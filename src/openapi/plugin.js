import { openapi } from './routes/get.js'

/** @import { HapiServer } from '#common/hapi-types.js' */

/** The OpenAPI module's routes. */
export const openapiRoutesPlugin = {
  name: 'openapi-routes',
  /** @param {HapiServer} server */
  register: (server) => {
    server.route([openapi])
  }
}
