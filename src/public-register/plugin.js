import { generateLatestPublicRegister } from './routes/index.js'

export { s3PublicRegisterRepositoryPlugin } from './repository/s3.plugin.js'

/** The public register's routes. */
export const publicRegisterRoutesPlugin = {
  name: 'public-register-routes',
  dependencies: [
    'organisationReadRepository',
    'publicRegisterRepository',
    'reportsRepository',
    'systemLogsRepository'
  ],

  /** @param {import('#common/hapi-types.js').HapiServer} server */
  register: (server) => {
    server.route([generateLatestPublicRegister])
  }
}
