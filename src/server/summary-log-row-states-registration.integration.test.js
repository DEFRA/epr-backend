import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

import { startMongoServer } from '#vite/fixtures/mongo-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { SUMMARY_LOG_ROW_STATES_COLLECTION_NAME } from '#waste-records/test-support.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'

/** @import { RunningMongo } from '#vite/fixtures/mongo-server.js' */

vi.mock(
  '#adapters/sqs-command-executor/sqs-command-executor.plugin.js',
  async () => import('#adapters/sqs-command-executor/mock.plugin.js')
)
vi.mock(
  '#plugins/dlq-admin.js',
  async () => import('#plugins/dlq-admin.mock.plugin.js')
)

const startMongo = async () => {
  const mongo = await startMongoServer()
  process.env.MONGO_URI = mongo.uri
  return mongo
}

const bootServer = async () => {
  process.env.MONGO_DATABASE = `epr-backend-test-${randomUUID()}`
  const { createServer } = await import('#server/server.js')
  const server = await createServer()
  await server.initialize()
  // The mongoDb plugin decorates `db` and repository plugins decorate `app`;
  // neither is on Hapi's Server type, so project to the test's dynamic shape.
  return /** @type {*} */ (server)
}

describe('summary-log-row-states repository registration', () => {
  setupAuthContext()

  let server
  /** @type {RunningMongo} */
  let mongo

  beforeAll(async () => {
    mongo = await startMongo()
    server = await bootServer()
  })

  afterAll(async () => {
    await server.db.dropDatabase()
    await server.stop()
    await mongo.stop()
  })

  it('constructs the row-state repository', () => {
    expect(server.app.summaryLogRowStatesRepository).toBeDefined()
  })

  it('provides the tonnage query over the row states collection', async () => {
    const rowStates = server.db.collection(
      SUMMARY_LOG_ROW_STATES_COLLECTION_NAME
    )
    const { insertedId } = await rowStates.insertOne({
      organisationNumber: '500001',
      registrationNumber: 'R-001',
      accreditationNumber: null,
      wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
      processingType: PROCESSING_TYPES.EXPORTER,
      rowId: 'row-1',
      data: {
        TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 12.5,
        DATE_OF_EXPORT: '2026-03-15'
      },
      summaryLogIds: ['summary-log-1']
    })

    try {
      expect(
        await server.app.tonnageQuery.findRegistrationTonnages([
          'summary-log-1'
        ])
      ).toEqual([
        {
          organisationNumber: '500001',
          registrationNumber: 'R-001',
          year: 2026,
          monthNumber: 3,
          month: 'Mar',
          type: 'Exporter',
          totalTonnage: 12.5
        }
      ])
    } finally {
      await rowStates.deleteOne({ _id: insertedId })
    }
  })

  it('creates the empty collection with its indexes', async () => {
    const indexes = await server.db
      .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
      .listIndexes()
      .toArray()

    const indexesByName = Object.fromEntries(
      indexes.map((index) => [index.name, index])
    )

    expect(indexesByName).toHaveProperty('summary_log_membership_by_id')
    expect(indexesByName.summary_log_row_state_identity_by_year.unique).toBe(
      true
    )

    const documentCount = await server.db
      .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
      .countDocuments()

    expect(documentCount).toBe(0)
  })
})
