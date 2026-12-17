import { runDuplicateRowImpact } from './run-duplicate-row-impact.js'

/** @import { HapiServer, StartedServer } from '#common/hapi-types.js' */

/**
 * Measures the duplicate summary-log row states once the server has started,
 * without holding up the start.
 */
export const duplicateRowImpactPlugin = {
  name: 'duplicate-row-impact',
  dependencies: [
    'mongodb',
    'summaryLogRowStatesRepository',
    'summaryLogsRepository',
    'reportsRepository',
    'organisationsRepository'
  ],

  /** @param {HapiServer} server */
  register: (server) => {
    server.events.on('start', () => {
      void runDuplicateRowImpact(
        /** @type {StartedServer} */ (/** @type {unknown} */ (server))
      )
    })
  }
}
