import { createOrganisationsRepository } from './mongodb.js'
import { registerDependency } from '#plugins/register-dependency.js'

/**
 * @typedef {Object} MongoOrganisationsRepositoryPluginOptions
 * @property {import('#common/helpers/polling/read-at-minimum-version.js').ConsistencyBudget} [eventualConsistency] - how long a read waits for a version to reach the secondary
 */

export const mongoOrganisationsRepositoryPlugin = {
  name: 'organisationsRepository',
  version: '1.0.0',
  dependencies: ['mongodb'],

  /** @param {MongoOrganisationsRepositoryPluginOptions} [options] */
  register: async (server, options = {}) => {
    const factory = await createOrganisationsRepository(
      server.db,
      options.eventualConsistency
    )
    const repository = factory()

    registerDependency(
      server,
      'organisationAdministrationRepository',
      () => repository
    )
    registerDependency(
      server,
      'organisationLinkingRepository',
      () => repository
    )
  }
}
