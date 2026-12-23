import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

import { toOrganisationNumber } from '#domain/organisations/numbers.js'
import { PRN_STATUS } from '#packaging-recycling-notes/index.js'
import { buildAwaitingAcceptancePrn } from '#packaging-recycling-notes/test-support.js'
import { startMongoServer } from '#vite/fixtures/mongo-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

/** @import { Server } from '@hapi/hapi' */
/** @import { RunningMongo } from '#vite/fixtures/mongo-server.js' */
/** @import { Db } from 'mongodb' */

vi.mock(
  '#adapters/sqs-command-executor/sqs-command-executor.plugin.js',
  async () => import('#adapters/sqs-command-executor/mock.plugin.js')
)
vi.mock(
  '#plugins/dlq-admin.js',
  async () => import('#plugins/dlq-admin.mock.plugin.js')
)

describe('packaging recycling notes registration', () => {
  setupAuthContext()

  /** @type {Server & { db: Db }} */
  let server
  /** @type {RunningMongo} */
  let mongo

  beforeAll(async () => {
    mongo = await startMongoServer()
    process.env.MONGO_URI = mongo.uri
    process.env.MONGO_DATABASE = `epr-backend-test-${randomUUID()}`
    const { createServer } = await import('#server/server.js')
    server = /** @type {Server & { db: Db }} */ (await createServer())
    await server.initialize()
  })

  afterAll(async () => {
    await server.db.dropDatabase()
    await server.stop()
    await mongo.stop()
  })

  it('registers the PRN repository', () => {
    expect(server.app.packagingRecyclingNotesRepository).toBeDefined()
  })

  it('leaves the configured test organisations out of the PRN status listing', async () => {
    const repository = server.app.packagingRecyclingNotesRepository
    const testOrganisationPrn = await repository.create(
      buildAwaitingAcceptancePrn({
        organisation: {
          name: 'Test Reprocessor',
          organisationNumber: toOrganisationNumber('999999')
        }
      })
    )
    const realOrganisationPrn = await repository.create(
      buildAwaitingAcceptancePrn({
        organisation: {
          name: 'Real Reprocessor',
          organisationNumber: toOrganisationNumber('500002')
        }
      })
    )

    const { items } = await repository.findByStatus({
      statuses: [PRN_STATUS.AWAITING_ACCEPTANCE],
      limit: 10
    })

    const listedIds = items.map((prn) => prn.id)
    expect(listedIds).toContain(realOrganisationPrn.id)
    expect(listedIds).not.toContain(testOrganisationPrn.id)
  })

  it('registers the PRN routes', () => {
    expect(
      server.registrations['packaging-recycling-notes-routes']
    ).toBeDefined()
  })

  it('registers the startup sweep of stale PRN projections', () => {
    expect(
      server.registrations['reconcile-stale-prn-projections']
    ).toBeDefined()
  })
})
