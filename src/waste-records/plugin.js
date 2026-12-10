import { portAdapter } from '#plugins/port-adapter.js'
import { createTonnageQuery } from './repository/tonnage-query.mongodb.js'

export { mongoSummaryLogRowStatesRepositoryPlugin } from './repository/mongodb.plugin.js'

/** The MongoDB adapter for the tonnage query. */
export const tonnageQueryPlugin = portAdapter({
  provides: 'tonnageQuery',
  needs: ['mongodb'],
  build: (_options, { mongodb }) => {
    const tonnageQuery = {
      findRegistrationTonnages: createTonnageQuery(mongodb)
    }
    return () => tonnageQuery
  }
})
