import { portAdapter } from '#plugins/port-adapter.js'
import { createMongoTonnageQuery } from './repository/tonnage-query.mongodb.js'

export { mongoSummaryLogRowStatesRepositoryPlugin } from './repository/mongodb.plugin.js'
export { duplicateRowImpactPlugin } from './duplicate-row-impact/duplicate-row-impact.plugin.js'

/** The MongoDB adapter for the tonnage query. */
export const tonnageQueryPlugin = portAdapter({
  provides: 'tonnageQuery',
  needs: ['mongodb'],
  build: (_options, { mongodb }) => {
    const tonnageQuery = createMongoTonnageQuery(mongodb)
    return () => tonnageQuery
  }
})
