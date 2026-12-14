import { createInMemoryOrganisationsRepository } from './inmemory.js'
import { registerDependency } from '#plugins/register-dependency.js'

/** @import { Replication } from '#common/helpers/lagging-store.js' */

/**
 * @param {Object[]} [initialOrganisations]
 * @param {Replication} [replication]
 * @returns {import('@hapi/hapi').Plugin<void>}
 */
export function createInMemoryOrganisationsRepositoryPlugin(
  initialOrganisations,
  replication
) {
  const factory = createInMemoryOrganisationsRepository(
    initialOrganisations,
    replication
  )
  const repository = factory()

  return {
    name: 'organisationsRepository',
    register: (server) => {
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
}
