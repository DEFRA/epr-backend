import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { Db, MongoClient } from 'mongodb'
import { LockManager } from 'mongo-locks'
import { randomUUID } from 'node:crypto'
import { startMongoServer } from '#vite/fixtures/mongo-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

/** @import { HapiServer } from '#common/hapi-types.js' */
/** @import { RunningMongo } from '#vite/fixtures/mongo-server.js' */

vi.mock(
  '#adapters/sqs-command-executor/sqs-command-executor.plugin.js',
  async () => import('#adapters/sqs-command-executor/mock.plugin.js')
)
vi.mock(
  '#plugins/dlq-admin.js',
  async () => import('#plugins/dlq-admin.mock.plugin.js')
)

describe('MongoDB plugin', () => {
  let server
  /** @type {RunningMongo} */
  let mongo
  let originalMongoDatabase
  const testDbName = `epr-backend-test-${randomUUID()}`
  setupAuthContext()

  beforeAll(async () => {
    mongo = await startMongoServer()
    originalMongoDatabase = process.env.MONGO_DATABASE
    process.env.MONGO_URI = mongo.uri
    process.env.MONGO_DATABASE = testDbName

    const { createServer } = await import('#server/server.js')
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    if (server) {
      await server.db.dropDatabase()
      await server.stop()
    }
    process.env.MONGO_DATABASE = originalMongoDatabase
    await mongo.stop()
  })

  it('should have expected decorators', () => {
    expect(server.db).toBeInstanceOf(Db)
    expect(server.mongoClient).toBeInstanceOf(MongoClient)
    expect(server.locker).toBeInstanceOf(LockManager)
  })

  it('should have expected database name', () => {
    expect(server.db.databaseName).toBe(testDbName)
  })

  it('should have expected namespace', () => {
    expect(server.db.namespace).toBe(testDbName)
  })

  it('should handle re-initialization against existing database', async () => {
    const { createServer } = await import('#server/server.js')
    const server2 = await createServer()
    await server2.initialize()
    await server2.stop()

    expect(
      /** @type {HapiServer} */ (/** @type {unknown} */ (server2)).db
    ).toBeInstanceOf(Db)
  })
})
