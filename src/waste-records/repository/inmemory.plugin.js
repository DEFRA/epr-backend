import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemorySummaryLogRowStatesRepository } from './inmemory.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */

/** @param {LaggingStores} [laggingStores] */
export function createInMemorySummaryLogRowStatesRepositoryPlugin(
  laggingStores
) {
  const repository = createInMemorySummaryLogRowStatesRepository(
    undefined,
    laggingStores
  )()

  return portAdapter({
    provides: 'summaryLogRowStatesRepository',
    needs: [],
    build: () => () => repository
  })
}
