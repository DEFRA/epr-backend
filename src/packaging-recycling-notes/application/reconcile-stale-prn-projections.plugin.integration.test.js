import { randomUUID } from 'node:crypto'

import Hapi from '@hapi/hapi'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient, ObjectId } from 'mongodb'
import { describe, beforeEach, afterEach, expect, vi } from 'vitest'

import { logger } from '#common/helpers/logging/logger.js'
import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import {
  packagingRecyclingNotesRepositoryPlugin,
  prnLedgerCheckpointsRepositoryPlugin
} from '#packaging-recycling-notes/plugin.js'
import {
  buildAccreditationKeys,
  buildAwaitingAcceptancePrn,
  underAccreditation
} from '#packaging-recycling-notes/repository/contract/test-data.js'
import {
  COLLECTION_NAME as PACKAGING_RECYCLING_NOTES_COLLECTION_NAME,
  createMongoPackagingRecyclingNotesRepository
} from '#packaging-recycling-notes/repository/mongodb.js'
import {
  buildPrnCreatedEvent,
  buildPrnIssuedEvent,
  buildPrnRejectedEvent,
  createMongoLedgerRepository,
  mongoLedgerRepositoryPlugin,
  mongoWasteBalanceServicePlugin
} from '#waste-balances/test-support.js'

import { reconcileStalePrnProjectionsPlugin } from './reconcile-stale-prn-projections.plugin.js'

/** @import { Plugin, Server } from '@hapi/hapi' */
/** @import { Db } from 'mongodb' */

// The shell's control flow (lock held, errors) is unit-tested with mocks in
// run-reconcile-stale-prn-projections.test.js. This starts a server with the
// production PRN, checkpoint and ledger repository plugins and the sweep's
// plugin over a real database, because the sweep is fire-and-forget and a
// broken wiring would only log. The PRN is stored without listing its ledger,
// as one stored before the create route listed ledgers was, so the seed lists
// it.
vi.mock('#common/helpers/logging/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

const sweepPlugin = /** @type {Plugin<void>} */ (
  /** @type {unknown} */ (reconcileStalePrnProjectionsPlugin)
)

const grantingLocker = () => ({
  lock: async () => ({ free: async () => {} })
})

/**
 * @typedef {object} SweepFixtures
 * @property {MongoClient} mongoClient
 * @property {Db} database
 */

const it = /** @type {import('vitest').TestAPI<SweepFixtures>} */ (
  mongoIt.extend({
    mongoClient: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      await use(client)
      await client.close()
    },
    database: async ({ mongoClient }, use) => {
      await use(mongoClient.db(`stale-prn-sweep-plugin-${randomUUID()}`))
    }
  })
)

/**
 * Seeds a PRN stored at `awaiting_acceptance` with watermark 2, on a ledger
 * whose rejection at slot 3 it has never applied, so its stored status lags
 * its ledger.
 *
 * @param {Db} database
 */
const seedDriftingPrn = async (database) => {
  const ids = buildAccreditationKeys()
  const repository = (
    await createMongoPackagingRecyclingNotesRepository(database, [])
  )(logger)
  const created = await repository.create(
    buildAwaitingAcceptancePrn({
      ...underAccreditation(ids),
      lastAppliedEventNumber: 2
    })
  )
  const ledgerRepository = (await createMongoLedgerRepository(database))()
  const payload = { prnId: created.id, amount: 50 }
  await ledgerRepository.appendEvents([
    buildPrnCreatedEvent({ ...ids, number: 1, payload }),
    buildPrnIssuedEvent({
      ...ids,
      number: 2,
      payload: { ...payload, prnNumber: created.prnNumber }
    }),
    buildPrnRejectedEvent({ ...ids, number: 3, payload })
  ])
  return created.id
}

/** @param {Db} database */
const databaseProvider = (database) => ({
  name: 'mongodb',
  /** @param {Server} server */
  register: (server) => {
    server.decorate('server', 'db', database)
    server.decorate('server', 'locker', grantingLocker())
  }
})

describe('reconcileStalePrnProjectionsPlugin (integration)', () => {
  /** @type {Server | undefined} */
  let server

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(async () => {
    await server?.stop()
  })

  it('repairs a drifting PRN once a server with the production repositories starts', async ({
    database
  }) => {
    const id = await seedDriftingPrn(database)
    server = Hapi.server()
    server.decorate('server', 'logger', logger)
    await server.register(databaseProvider(database))
    await server.register({
      plugin: packagingRecyclingNotesRepositoryPlugin,
      options: { excludeOrganisationNumbers: [] }
    })
    await server.register([
      prnLedgerCheckpointsRepositoryPlugin,
      mongoLedgerRepositoryPlugin,
      mongoWasteBalanceServicePlugin,
      sweepPlugin
    ])

    await server.start()

    await vi.waitFor(
      () =>
        expect(logger.info).toHaveBeenCalledWith({
          message:
            'Reconcile stale PRN projections: ledgers=1 moved=1 unreadable=0 checked=1 notFound=0 drifting=1 repaired=1 folded=1 stamped=0 stillDrifting=0 failed=0'
        }),
      { timeout: 5000 }
    )
    const stored = await database
      .collection(PACKAGING_RECYCLING_NOTES_COLLECTION_NAME)
      .findOne({ _id: ObjectId.createFromHexString(id) })
    expect(stored).toMatchObject({
      status: { currentStatus: PRN_STATUS.AWAITING_CANCELLATION },
      version: 2,
      lastAppliedEventNumber: 3
    })
  })
})
