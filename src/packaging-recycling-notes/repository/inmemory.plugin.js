import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemoryPackagingRecyclingNotesRepository } from './inmemory.js'

/** @import { PackagingRecyclingNote } from '../domain/model.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/**
 * The in-memory adapter for the PRN repository, which the test server
 * registers.
 *
 * @param {PackagingRecyclingNote[]} [initialPrns]
 * @param {LaggingStores} [laggingStores]
 */
export function createInMemoryPackagingRecyclingNotesRepositoryPlugin(
  initialPrns,
  laggingStores
) {
  const factory = createInMemoryPackagingRecyclingNotesRepository(
    initialPrns,
    [],
    laggingStores
  )

  return portAdapter({
    provides: 'packagingRecyclingNotesRepository',
    needs: [],
    build:
      () =>
      ({ logger }) =>
        factory(logger)
  })
}
