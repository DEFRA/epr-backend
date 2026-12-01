import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemoryOverseasSiteDecisionsRepository } from './inmemory.js'

/** The in-memory adapter for the overseas site decisions repository. */
export const createInMemoryOverseasSiteDecisionsRepositoryPlugin = () => {
  const createRepository = createInMemoryOverseasSiteDecisionsRepository()
  return portAdapter({
    provides: 'overseasSiteDecisionsRepository',
    needs: [],
    build:
      () =>
      ({ logger }) =>
        createRepository(logger)
  })
}
