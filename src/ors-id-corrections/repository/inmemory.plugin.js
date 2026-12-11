import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemoryOrsIdCorrectionsRepository } from './inmemory.js'

/** The in-memory adapter for the ORS ID corrections repository. */
export const createInMemoryOrsIdCorrectionsRepositoryPlugin = () => {
  const createRepository = createInMemoryOrsIdCorrectionsRepository()
  return portAdapter({
    provides: 'orsIdCorrectionsRepository',
    needs: [],
    build:
      () =>
      ({ logger }) =>
        createRepository(logger)
  })
}
