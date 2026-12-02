import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemoryOverseasSiteInvestigationFlagsRepository } from './inmemory.js'

/** The in-memory adapter for the overseas site investigation flags repository. */
export const createInMemoryOverseasSiteInvestigationFlagsRepositoryPlugin =
  () => {
    const createRepository =
      createInMemoryOverseasSiteInvestigationFlagsRepository()
    return portAdapter({
      provides: 'overseasSiteInvestigationFlagsRepository',
      needs: [],
      build:
        () =>
        ({ logger }) =>
          createRepository(logger)
    })
  }
