import { createSummaryLogsRepository } from './mongodb.js'
import { registerDependency } from '#plugins/register-dependency.js'
import { createS3Client } from '#common/helpers/s3/s3-client.js'
import { config } from '#root/config.js'

const SIXTY_SECONDS = 60

/**
 * @typedef {Object} MongoSummaryLogsRepositoryPluginOptions
 * @property {import('#common/helpers/polling/read-at-minimum-version.js').ConsistencyBudget} [eventualConsistency] - how long a read waits for a version to reach the secondary
 */

// Per-request instantiation: needs request.logger for update conflict logging.
export const mongoSummaryLogsRepositoryPlugin = {
  name: 'summaryLogsRepository',
  version: '1.0.0',
  dependencies: ['mongodb'],

  /** @param {MongoSummaryLogsRepositoryPluginOptions} [options] */
  register: async (server, options = {}) => {
    const s3Client = createS3Client({
      region: config.get('awsRegion'),
      endpoint: config.get('s3Endpoint'),
      forcePathStyle: config.get('isDevelopment')
    })

    const factory = await createSummaryLogsRepository(
      server.db,
      { s3Client, preSignedUrlExpiry: SIXTY_SECONDS },
      options.eventualConsistency
    )

    registerDependency(server, 'summaryLogsRepository', (request) =>
      factory(request.logger)
    )
  }
}
