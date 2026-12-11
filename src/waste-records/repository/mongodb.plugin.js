import { portAdapter } from '#plugins/port-adapter.js'
import { createMongoSummaryLogRowStatesRepository } from './mongodb.js'

export const mongoSummaryLogRowStatesRepositoryPlugin = portAdapter({
  provides: 'summaryLogRowStatesRepository',
  needs: ['mongodb'],
  build: async (_options, { mongodb }) => {
    const createRepository =
      await createMongoSummaryLogRowStatesRepository(mongodb)
    const repository = createRepository()
    return () => repository
  }
})
