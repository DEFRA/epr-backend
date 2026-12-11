import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemoryTonnageQuery } from './tonnage-query.inmemory.js'

export function createInMemoryTonnageQueryPlugin() {
  return portAdapter({
    provides: 'tonnageQuery',
    needs: ['summaryLogRowStatesRepository'],
    build: (_options, { summaryLogRowStatesRepository }) => {
      const tonnageQuery = createInMemoryTonnageQuery(
        summaryLogRowStatesRepository
      )
      return () => tonnageQuery
    }
  })
}
