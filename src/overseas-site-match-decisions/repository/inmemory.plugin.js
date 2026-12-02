import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemoryOverseasSiteMatchDecisionsRepository } from './inmemory.js'

/** The in-memory adapter for the overseas site match decisions repository. */
export const createInMemoryOverseasSiteMatchDecisionsRepositoryPlugin = () => {
  const createRepository = createInMemoryOverseasSiteMatchDecisionsRepository()
  return portAdapter({
    provides: 'overseasSiteMatchDecisionsRepository',
    needs: [],
    build:
      () =>
      ({ logger }) =>
        createRepository(logger)
  })
}
