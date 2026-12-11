import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemorySummaryLogRowStatesRepository } from './inmemory.js'

export function createInMemorySummaryLogRowStatesRepositoryPlugin() {
  const repository = createInMemorySummaryLogRowStatesRepository()()

  return portAdapter({
    provides: 'summaryLogRowStatesRepository',
    needs: [],
    build: () => () => repository
  })
}
