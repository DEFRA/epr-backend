import { portAdapter } from '#plugins/port-adapter.js'
import { createMongoExternalAccreditationsRepository } from './external-accreditations/repository/mongodb.js'
import { createMongoOrganisationReadRepository } from './repository/mongodb-and-reg-accred-api.js'
import { devExternalAccreditationPut } from './routes/dev-external-accreditation-put.js'

/** @import { HapiServer } from '#common/hapi-types.js' */
/** @import { OrganisationReadRepositoryOptions } from './repository/mongodb-and-reg-accred-api.js' */

/**
 * The MongoDB adapter for the organisation read repository. Given
 * `regAccredApi`, it takes external accreditations from Reg Accred instead of
 * the `external-accreditations` collection. `openNextYear` opens next year as
 * well as this one.
 */
export const organisationReadRepositoryPlugin = portAdapter({
  provides: 'organisationReadRepository',
  needs: ['mongodb', 'overseasSitesRepository'],

  /** @param {OrganisationReadRepositoryOptions} options */
  build: (
    { openNextYear, regAccredApi },
    { mongodb, overseasSitesRepository }
  ) => {
    const createRepository = createMongoOrganisationReadRepository(mongodb, {
      openNextYear,
      regAccredApi
    })
    return ({ logger }) => createRepository({ overseasSitesRepository, logger })
  }
})

/**
 * The MongoDB adapter for the external accreditations repository, which
 * stores the accreditations the read model serves where Reg Accred is not
 * called.
 */
export const externalAccreditationsRepositoryPlugin = portAdapter({
  provides: 'externalAccreditationsRepository',
  needs: ['mongodb'],

  build: (_options, { mongodb }) =>
    createMongoExternalAccreditationsRepository(mongodb)
})

/**
 * The read model's dev routes, which store external accreditations. Without
 * `devEndpoints` it adds no route and needs no external accreditations
 * repository.
 */
export const organisationReadModelDevRoutesPlugin = {
  name: 'organisation-read-model-dev-routes',
  dependencies: ['organisationReadRepository'],

  /**
   * @param {HapiServer} server
   * @param {{ devEndpoints: boolean }} options
   */
  register: (server, { devEndpoints }) => {
    if (devEndpoints) {
      server.dependency('externalAccreditationsRepository')
      server.route([devExternalAccreditationPut])
    }
  }
}
