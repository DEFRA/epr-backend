import { createInMemoryOrganisationsRepository } from './inmemory.js'
import { registerDependency } from '#plugins/register-dependency.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * @param {Object[]} [initialOrganisations]
 * @param {LaggingStores} [laggingStores]
 * @returns {import('@hapi/hapi').Plugin<void>}
 */
export function createInMemoryOrganisationsRepositoryPlugin(
  initialOrganisations,
  laggingStores
) {
  const factory = createInMemoryOrganisationsRepository(
    initialOrganisations,
    laggingStores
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
