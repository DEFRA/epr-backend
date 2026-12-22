import { randomUUID } from 'node:crypto'

import { describe, expect, it as base, vi } from 'vitest'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient, ObjectId } from 'mongodb'
import Boom from '@hapi/boom'

import { createLaggingStores } from '#common/helpers/lagging-store.js'

import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import { prnLedgerId } from '#packaging-recycling-notes/domain/ledger-id.js'
import {
  createMongoPackagingRecyclingNotesRepository,
  COLLECTION_NAME as PACKAGING_RECYCLING_NOTES_COLLECTION_NAME
} from '#packaging-recycling-notes/repository/mongodb.js'
import { createMongoPrnLedgerCheckpointsRepository } from '#packaging-recycling-notes/repository/ledger-checkpoints/mongodb.js'
import { createInMemoryPrnLedgerCheckpointsRepository } from '#packaging-recycling-notes/repository/ledger-checkpoints/inmemory.js'
import { createInMemoryPackagingRecyclingNotesRepository } from '#packaging-recycling-notes/repository/inmemory.js'
import { PRN_VERSION_CONFLICT } from '#packaging-recycling-notes/repository/port.js'
import {
  buildAccreditationKeys,
  buildAwaitingAcceptancePrn,
  buildAwaitingAuthorisationPrn,
  buildCancelledPrn,
  PRN_YEAR,
  underAccreditation
} from '#packaging-recycling-notes/repository/contract/test-data.js'
import {
  createWasteBalanceService,
  WASTE_BALANCE_EVENTS_COLLECTION_NAME
} from '#waste-balances/index.js'
import {
  createInMemoryLedgerRepository,
  createMongoLedgerRepository,
  buildPrnCancelledAfterIssueEvent,
  buildPrnCreatedEvent,
  buildPrnCreationCancelledEvent,
  buildPrnIssuedEvent,
  buildPrnRejectedEvent,
  withNoteEventsLagging
} from '#waste-balances/test-support.js'

import { reconcileStalePrnProjections } from './reconcile-stale-prn-projections.js'
import { seedLedgerCheckpoints } from './seed-ledger-checkpoints.js'

/**
 * @typedef {import('#common/helpers/logging/logger.js').TypedLogger} TypedLogger
 * @typedef {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} PrnRepository
 * @typedef {import('#packaging-recycling-notes/repository/ledger-checkpoints/port.js').PrnLedgerCheckpointsRepository} CheckpointsRepository
 * @typedef {import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote} PackagingRecyclingNote
 * @typedef {import('#waste-balances/index.js').WasteBalanceLedgerRepository} LedgerRepository
 * @typedef {import('#waste-balances/index.js').WasteBalanceLedgerId} WasteBalanceLedgerId
 */

/** A complete TypedLogger stub — the reconciler paths under test log nothing. */
const stubLogger = () =>
  /** @type {TypedLogger} */ ({
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn()
  })

/**
 * The stores a sweep runs over. Each test gets a database of its own, so it
 * reads back only what it wrote.
 *
 * @typedef {object} SweepFixtures
 * @property {import('mongodb').Collection} prnCollection
 * @property {import('mongodb').Collection} ledgerCollection
 * @property {PrnRepository} prnRepository
 * @property {CheckpointsRepository} checkpointsRepository
 * @property {LedgerRepository} ledgerRepository
 * @property {ReturnType<typeof createWasteBalanceService>} service
 */

const it =
  /** @type {import('vitest').TestAPI<{ fixtures: SweepFixtures }>} */ (
    /** @type {unknown} */ (
      mongoIt.extend({
        mongoClient: async (/** @type {*} */ { db }, use) => {
          const client = await MongoClient.connect(db)
          await use(client)
          await client.close()
        },

        database: async (/** @type {*} */ { mongoClient }, use) => {
          await use(mongoClient.db(`stale-prn-sweep-${randomUUID()}`))
        },

        prnRepository: async (/** @type {*} */ { database }, use) => {
          const factory = await createMongoPackagingRecyclingNotesRepository(
            database,
            []
          )
          await use(factory(stubLogger()))
        },

        prnCollection: async (/** @type {*} */ { database }, use) => {
          await use(
            database.collection(PACKAGING_RECYCLING_NOTES_COLLECTION_NAME)
          )
        },

        ledgerCollection: async (/** @type {*} */ { database }, use) => {
          await use(database.collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME))
        },

        checkpointsRepository: async (/** @type {*} */ { database }, use) => {
          const factory =
            await createMongoPrnLedgerCheckpointsRepository(database)
          await use(factory())
        },

        ledgerRepository: async (/** @type {*} */ { database }, use) => {
          const factory = await createMongoLedgerRepository(database)
          await use(factory())
        },

        service: async (/** @type {*} */ { ledgerRepository }, use) => {
          await use(createWasteBalanceService(ledgerRepository))
        },

        fixtures: async (
          /** @type {*} */ {
            prnRepository,
            prnCollection,
            ledgerCollection,
            checkpointsRepository,
            ledgerRepository,
            service
          },
          use
        ) => {
          await use({
            prnRepository,
            prnCollection,
            ledgerCollection,
            checkpointsRepository,
            ledgerRepository,
            service
          })
        }
      })
    )
  )

/**
 * The ledger of the accreditation a test's PRNs are raised against.
 *
 * @param {ReturnType<typeof buildAccreditationKeys>} ids
 * @returns {WasteBalanceLedgerId}
 */
const ledgerOf = (ids) => ({ ...ids, year: PRN_YEAR })

/**
 * The stores a PRN's seeding writes to.
 *
 * @typedef {Pick<SweepFixtures, 'prnRepository' | 'checkpointsRepository' | 'ledgerRepository'>} SeedingStores
 */

/**
 * Stores a PRN and lists its ledger, as the create route does.
 *
 * @param {SeedingStores} fixtures
 * @param {Omit<PackagingRecyclingNote, 'id'>} prn
 */
const storePrn = async ({ prnRepository, checkpointsRepository }, prn) => {
  const created = await prnRepository.create(prn)
  await checkpointsRepository.registerLedger(prnLedgerId(created))
  return created
}

/**
 * Seeds a PRN stored at `awaiting_acceptance` with watermark 2, on a ledger
 * where its creation and issue sit at slots 1 and 2 and a rejection it has
 * never applied sits at slot 3, so its stored status lags the ledger.
 *
 * @param {SeedingStores} fixtures
 * @param {ReturnType<typeof buildAccreditationKeys>} [ids]
 */
const seedDriftingPrn = async (fixtures, ids = buildAccreditationKeys()) => {
  const created = await storePrn(
    fixtures,
    buildAwaitingAcceptancePrn({
      ...underAccreditation(ids),
      lastAppliedEventNumber: 2
    })
  )
  const ledgerId = ledgerOf(ids)
  const { value: head } =
    await fixtures.ledgerRepository.findLedgerHead(ledgerId)
  const first = (head?.latest.number ?? 0) + 1
  const payload = { prnId: created.id, amount: 50 }
  await fixtures.ledgerRepository.appendEvents([
    buildPrnCreatedEvent({ ...ledgerId, number: first, payload }),
    buildPrnIssuedEvent({
      ...ledgerId,
      number: first + 1,
      payload: { ...payload, prnNumber: created.prnNumber }
    }),
    buildPrnRejectedEvent({ ...ledgerId, number: first + 2, payload })
  ])
  return created
}

/**
 * Seeds a benign watermark-behind PRN in the real production shape: stored at
 * `cancelled` with NO watermark, so the catch-up replays the whole lifecycle
 * (created, issued, cancelled). The fold lands back on `cancelled`, so the
 * status is already correct and only the watermark lags. Returns the created
 * PRN.
 *
 * @param {SweepFixtures} fixtures
 */
const seedBenignDriftingPrn = async (fixtures) => {
  const ids = buildAccreditationKeys()
  const created = await storePrn(
    fixtures,
    buildCancelledPrn(underAccreditation(ids))
  )
  const ledgerId = ledgerOf(ids)
  const payload = { prnId: created.id, amount: 50 }
  await fixtures.ledgerRepository.appendEvents([
    buildPrnCreatedEvent({ ...ledgerId, number: 1, payload }),
    buildPrnIssuedEvent({
      ...ledgerId,
      number: 2,
      payload: { ...payload, prnNumber: created.prnNumber }
    }),
    buildPrnCancelledAfterIssueEvent({ ...ledgerId, number: 3, payload })
  ])
  return created
}

/**
 * @param {import('mongodb').Collection} prnCollection
 * @param {string} id
 */
const findStored = (prnCollection, id) =>
  prnCollection.findOne({ _id: ObjectId.createFromHexString(id) })

/**
 * The checkpoint the sweep holds on a ledger.
 *
 * @param {CheckpointsRepository} checkpointsRepository
 * @param {WasteBalanceLedgerId} ledgerId
 */
const checkpointOf = async (checkpointsRepository, ledgerId) =>
  (await checkpointsRepository.findAll()).find(
    (checkpoint) =>
      checkpoint.ledgerId.accreditationNumber === ledgerId.accreditationNumber
  )?.checkedUpTo

describe('reconcileStalePrnProjections', () => {
  describe('the ledgers it reads', () => {
    it('reads no PRN when every checkpoint is current', async ({
      fixtures
    }) => {
      const { prnRepository, checkpointsRepository, service } = fixtures
      await seedDriftingPrn(fixtures)
      await reconcileStalePrnProjections(fixtures)
      const findById = vi.spyOn(prnRepository, 'findById')
      const prnCatchupEvents = vi.spyOn(service, 'prnCatchupEvents')

      const result = await reconcileStalePrnProjections({
        prnRepository,
        checkpointsRepository,
        service
      })

      expect(result).toMatchObject({
        ledgers: 1,
        moved: 0,
        checked: 0,
        drifting: 0
      })
      expect(findById).not.toHaveBeenCalled()
      expect(prnCatchupEvents).not.toHaveBeenCalled()
    })

    it('reads a listed ledger that has no events yet as current', async ({
      fixtures
    }) => {
      const ids = buildAccreditationKeys()
      await fixtures.checkpointsRepository.registerLedger(ledgerOf(ids))

      const result = await reconcileStalePrnProjections(fixtures)

      expect(result).toMatchObject({ ledgers: 1, moved: 0, checked: 0 })
    })

    it('sweeps a ledger that is listed and was just listed once, from its own checkpoint', async ({
      fixtures
    }) => {
      const ledgerId = ledgerOf(buildAccreditationKeys())
      await fixtures.checkpointsRepository.registerLedger(ledgerId)
      await fixtures.checkpointsRepository.advance(ledgerId, 3)
      const prnIdsInLedgerAfter = vi.spyOn(
        fixtures.service,
        'prnIdsInLedgerAfter'
      )

      const result = await reconcileStalePrnProjections(fixtures, [ledgerId])

      expect(result).toMatchObject({ ledgers: 1 })
      expect(prnIdsInLedgerAfter).toHaveBeenCalledExactlyOnceWith(ledgerId, 3)
    })

    it('moves the checkpoint to the version it read once every PRN is current', async ({
      fixtures
    }) => {
      const ids = buildAccreditationKeys()
      await seedDriftingPrn(fixtures, ids)

      await reconcileStalePrnProjections(fixtures)

      expect(
        await checkpointOf(fixtures.checkpointsRepository, ledgerOf(ids))
      ).toBe(3)
    })

    it('checks only the PRNs named by events past the checkpoint', async ({
      fixtures
    }) => {
      const ids = buildAccreditationKeys()
      const settled = await seedDriftingPrn(fixtures, ids)
      await reconcileStalePrnProjections(fixtures)
      const drifting = await seedDriftingPrn(fixtures, ids)

      const result = await reconcileStalePrnProjections(fixtures)

      expect(result).toMatchObject({
        moved: 1,
        checked: 1,
        drifting: 1,
        repaired: 1
      })
      expect(result.reports.map((report) => report.prnId)).toEqual([
        drifting.id
      ])
      expect(result.reports.map((report) => report.prnId)).not.toContain(
        settled.id
      )
      expect(
        await checkpointOf(fixtures.checkpointsRepository, ledgerOf(ids))
      ).toBe(6)
    })

    it('leaves a PRN untouched when only a sibling on its ledger has moved', async ({
      fixtures
    }) => {
      const { prnCollection } = fixtures
      const ids = buildAccreditationKeys()
      const quiet = await storePrn(
        fixtures,
        buildAwaitingAuthorisationPrn(underAccreditation(ids))
      )
      await seedDriftingPrn(fixtures, ids)

      await reconcileStalePrnProjections(fixtures)

      const stored = await findStored(prnCollection, quiet.id)
      expect(stored?.version).toBe(1)
      expect(stored?.status.currentStatus).toBe(
        PRN_STATUS.AWAITING_AUTHORISATION
      )
    })
  })

  describe('a ledger it cannot read in full', () => {
    it('reports a ledger whose read fails, keeps its checkpoint, and still repairs every other moved ledger', async ({
      fixtures
    }) => {
      const { prnCollection, checkpointsRepository, service } = fixtures
      const before = await seedDriftingPrn(fixtures)
      const unread = await seedDriftingPrn(fixtures)
      const after = await seedDriftingPrn(fixtures)
      const unreadLedgerId = prnLedgerId(unread)

      const result = await reconcileStalePrnProjections({
        ...fixtures,
        service: {
          ...service,
          prnIdsInLedgerAfter: async (ledgerId, afterEventNumber) => {
            if (
              ledgerId.accreditationNumber ===
              unreadLedgerId.accreditationNumber
            ) {
              throw new Error('connection reset')
            }
            return service.prnIdsInLedgerAfter(ledgerId, afterEventNumber)
          }
        }
      })

      expect(result).toMatchObject({
        ledgers: 3,
        moved: 2,
        unreadable: 1,
        checked: 2,
        repaired: 2,
        failed: 0,
        failures: [],
        unreadableLedgers: [
          { ledgerId: unreadLedgerId, error: 'Error: connection reset' }
        ]
      })
      for (const repaired of [before, after]) {
        const stored = await findStored(prnCollection, repaired.id)
        expect(stored?.status.currentStatus).toBe(
          PRN_STATUS.AWAITING_CANCELLATION
        )
        expect(
          await checkpointOf(checkpointsRepository, prnLedgerId(repaired))
        ).toBe(3)
      }
      const storedUnread = await findStored(prnCollection, unread.id)
      expect(storedUnread?.version).toBe(1)
      expect(await checkpointOf(checkpointsRepository, unreadLedgerId)).toBe(0)
    })

    it('fails only the PRN named by a malformed head event, and still checks the rest of its ledger and every other ledger', async ({
      fixtures
    }) => {
      const { ledgerCollection, checkpointsRepository } = fixtures
      const ids = buildAccreditationKeys()
      const ledgerId = ledgerOf(ids)
      const named = await seedDriftingPrn(fixtures, ids)
      const sibling = await seedDriftingPrn(fixtures, ids)
      const elsewhere = await seedDriftingPrn(fixtures)
      await ledgerCollection.insertOne({
        ...ledgerId,
        number: 7,
        kind: 'not-a-ledger-event-kind',
        payload: { prnId: named.id }
      })

      const result = await reconcileStalePrnProjections(fixtures)

      expect(result).toMatchObject({
        ledgers: 2,
        moved: 2,
        unreadable: 0,
        checked: 3,
        repaired: 2,
        failed: 1
      })
      expect(result.failures.map(({ prnId }) => prnId)).toEqual([named.id])
      expect(result.reports.map(({ prnId }) => prnId).toSorted()).toEqual(
        [sibling.id, elsewhere.id].toSorted()
      )
      expect(await checkpointOf(checkpointsRepository, ledgerId)).toBe(0)
      expect(
        await checkpointOf(checkpointsRepository, prnLedgerId(elsewhere))
      ).toBe(3)
    })
  })

  it('names a PRN it cannot find, and keeps its ledger checkpoint', async ({
    fixtures
  }) => {
    const ids = buildAccreditationKeys()
    const ledgerId = ledgerOf(ids)
    const prnId = new ObjectId().toHexString()
    await fixtures.checkpointsRepository.registerLedger(ledgerId)
    await fixtures.ledgerRepository.appendEvents([
      buildPrnCreatedEvent({
        ...ledgerId,
        number: 1,
        payload: { prnId, amount: 50 }
      })
    ])

    const result = await reconcileStalePrnProjections(fixtures)

    expect(result).toMatchObject({
      checked: 1,
      notFound: 1,
      notFoundPrnIds: [prnId],
      drifting: 0,
      repaired: 0,
      stillDrifting: 0,
      failed: 0
    })
    expect(result.reports).toEqual([])
    expect(await checkpointOf(fixtures.checkpointsRepository, ledgerId)).toBe(0)
  })

  it('isolates a malformed document, keeps its ledger checkpoint, and still reconciles the rest', async ({
    fixtures
  }) => {
    const { prnCollection, checkpointsRepository, ledgerRepository } = fixtures
    // A document named by an unapplied event fails the read schema. It must
    // fail only itself, not abort the sweep over the good PRN on another
    // ledger, and its own ledger must be checked again next time.
    const badIds = buildAccreditationKeys()
    const badLedgerId = ledgerOf(badIds)
    const { insertedId } = await prnCollection.insertOne(
      /** @type {*} */ ({
        registration: { registrationNumber: badIds.registrationNumber },
        accreditation: {
          accreditationNumber: badIds.accreditationNumber,
          accreditationYear: PRN_YEAR
        },
        notAValidPrn: true
      })
    )
    await checkpointsRepository.registerLedger(badLedgerId)
    await ledgerRepository.appendEvents([
      buildPrnCreatedEvent({
        ...badLedgerId,
        number: 1,
        payload: { prnId: insertedId.toHexString(), amount: 50 }
      })
    ])
    const created = await seedDriftingPrn(fixtures)

    const result = await reconcileStalePrnProjections(fixtures)

    expect(result).toMatchObject({ ledgers: 2, drifting: 1, failed: 1 })
    expect(result.reports.map((report) => report.prnId)).toEqual([created.id])
    expect(result.failures).toHaveLength(1)
    expect(result.failures[0].prnId).toBe(insertedId.toHexString())
    expect(result.failures[0].error).toBeTypeOf('string')
    expect(await checkpointOf(checkpointsRepository, badLedgerId)).toBe(0)
  })

  it('leaves a current projection untouched', async ({ fixtures }) => {
    const { prnCollection, ledgerRepository } = fixtures
    const ids = buildAccreditationKeys()
    const ledgerId = ledgerOf(ids)
    const created = await storePrn(
      fixtures,
      buildAwaitingAuthorisationPrn({
        ...underAccreditation(ids),
        lastAppliedEventNumber: 1
      })
    )
    // The event sits at the watermark, not past it — nothing to apply.
    await ledgerRepository.appendEvents([
      buildPrnCreatedEvent({
        ...ledgerId,
        number: 1,
        payload: { prnId: created.id, amount: 50 }
      })
    ])

    const result = await reconcileStalePrnProjections(fixtures)

    expect(result).toMatchObject({
      checked: 1,
      drifting: 0,
      repaired: 0,
      stillDrifting: 0
    })
    expect(result.reports).toEqual([])
    const stored = await findStored(prnCollection, created.id)
    expect(stored?.version).toBe(1)
    expect(stored?.status.currentStatus).toBe(PRN_STATUS.AWAITING_AUTHORISATION)
  })

  it('folds and persists a drifting projection in a moved ledger, reporting what it found', async ({
    fixtures
  }) => {
    const { prnCollection } = fixtures
    const created = await seedDriftingPrn(fixtures)

    const result = await reconcileStalePrnProjections(fixtures)

    expect(result).toMatchObject({
      ledgers: 1,
      moved: 1,
      drifting: 1,
      repaired: 1,
      folded: 1,
      stamped: 0,
      stillDrifting: 0
    })
    expect(result.reports).toEqual([
      {
        prnId: created.id,
        prnNumber: created.prnNumber,
        currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
        lastAppliedEventNumber: 2,
        unappliedCount: 1,
        minUnappliedNumber: 3,
        wouldBecomeStatus: PRN_STATUS.AWAITING_CANCELLATION
      }
    ])

    const stored = await findStored(prnCollection, created.id)
    expect(stored?.version).toBe(2)
    expect(stored?.status.currentStatus).toBe(PRN_STATUS.AWAITING_CANCELLATION)
    expect(stored?.lastAppliedEventNumber).toBe(3)
    expect(stored?.status.rejected).toBeDefined()
  })

  it('stamps only the watermark for benign drift, leaving status and history untouched', async ({
    fixtures
  }) => {
    const { prnCollection } = fixtures
    const created = await seedBenignDriftingPrn(fixtures)
    const before = await findStored(prnCollection, created.id)

    const result = await reconcileStalePrnProjections(fixtures)

    expect(result).toMatchObject({
      drifting: 1,
      repaired: 1,
      folded: 0,
      stamped: 1,
      stillDrifting: 0,
      failed: 0
    })
    // The fold would have replayed the whole lifecycle (no watermark), which is
    // exactly the case a full fold would have duplicated a five-entry history.
    // The report marks it benign by folding to the status it already carries.
    expect(result.reports).toEqual([
      {
        prnId: created.id,
        prnNumber: created.prnNumber,
        currentStatus: PRN_STATUS.CANCELLED,
        lastAppliedEventNumber: undefined,
        unappliedCount: 3,
        minUnappliedNumber: 1,
        wouldBecomeStatus: PRN_STATUS.CANCELLED
      }
    ])

    const after = await findStored(prnCollection, created.id)
    // The watermark advanced to the latest event and the CAS bumped the version.
    expect(after?.lastAppliedEventNumber).toBe(3)
    expect(after?.version).toBe(before?.version + 1)
    // Nothing else moved: no fold, so the status subtree, history and audit
    // fields are byte-identical to the stored document.
    expect(after?.status).toEqual(before?.status)
    expect(after?.updatedAt).toEqual(before?.updatedAt)
    expect(after?.updatedBy).toEqual(before?.updatedBy)
  })

  it('repairs the rest, counts the losers and keeps their checkpoint when a persist loses its race', async ({
    fixtures
  }) => {
    const { prnCollection, prnRepository, checkpointsRepository } = fixtures
    const ids = buildAccreditationKeys()
    const throwing = await seedDriftingPrn(fixtures, ids)
    const nulling = await seedDriftingPrn(fixtures, ids)
    const winning = await seedDriftingPrn(fixtures)

    // A CAS miss surfaces two ways: the mongo repo returns null when the stored
    // version has moved; a watermark regression throws. Both leave drift.
    const guardedRepository = {
      ...prnRepository,
      persistProjection: async (/** @type {*} */ params) => {
        if (params.projection.id === throwing.id) {
          throw Boom.conflict('Version conflict', {
            kind: PRN_VERSION_CONFLICT
          })
        }
        if (params.projection.id === nulling.id) {
          return null
        }
        return prnRepository.persistProjection(params)
      }
    }

    const result = await reconcileStalePrnProjections({
      ...fixtures,
      prnRepository: guardedRepository
    })

    expect(result).toMatchObject({
      ledgers: 2,
      moved: 2,
      drifting: 3,
      repaired: 1,
      folded: 1,
      stamped: 0,
      stillDrifting: 2
    })

    const storedWinner = await findStored(prnCollection, winning.id)
    expect(storedWinner?.version).toBe(2)
    for (const loser of [throwing, nulling]) {
      const stored = await findStored(prnCollection, loser.id)
      expect(stored?.version).toBe(1)
    }
    expect(await checkpointOf(checkpointsRepository, ledgerOf(ids))).toBe(0)
    expect(
      await checkpointOf(checkpointsRepository, prnLedgerId(winning))
    ).toBe(3)
  })

  it('surfaces an unexpected repair error as a failure, and keeps its checkpoint', async ({
    fixtures
  }) => {
    const created = await seedDriftingPrn(fixtures)
    // A non-Boom error is not a guard rejection the repository has logged, so it
    // must not masquerade as a benign still-drifting outcome: it fails the PRN.
    const erroringRepository = {
      ...fixtures.prnRepository,
      persistProjection: async () => {
        throw new Error('connection reset')
      }
    }

    const result = await reconcileStalePrnProjections({
      ...fixtures,
      prnRepository: erroringRepository
    })

    expect(result).toMatchObject({
      drifting: 0,
      repaired: 0,
      stillDrifting: 0,
      failed: 1
    })
    expect(result.failures).toEqual([
      { prnId: created.id, error: 'Error: connection reset' }
    ])
    expect(
      await checkpointOf(fixtures.checkpointsRepository, prnLedgerId(created))
    ).toBe(0)
  })

  it('folds a projection that has applied no events, reporting a null PRN number', async ({
    fixtures
  }) => {
    const { prnCollection, ledgerRepository } = fixtures
    const ids = buildAccreditationKeys()
    const ledgerId = ledgerOf(ids)
    // Awaiting authorisation: created but never issued, so it carries no PRN
    // number and no watermark. A deletion it never applied leaves it adrift.
    const created = await storePrn(
      fixtures,
      buildAwaitingAuthorisationPrn(underAccreditation(ids))
    )
    await ledgerRepository.appendEvents([
      buildPrnCreationCancelledEvent({
        ...ledgerId,
        number: 1,
        payload: { prnId: created.id, amount: 50 }
      })
    ])

    const result = await reconcileStalePrnProjections(fixtures)

    expect(result).toMatchObject({
      drifting: 1,
      repaired: 1,
      folded: 1,
      stillDrifting: 0
    })
    const stored = await findStored(prnCollection, created.id)
    expect(stored?.status.currentStatus).toBe(PRN_STATUS.DELETED)
    expect(stored?.lastAppliedEventNumber).toBe(1)
    expect(result.reports).toEqual([
      {
        prnId: created.id,
        prnNumber: null,
        currentStatus: PRN_STATUS.AWAITING_AUTHORISATION,
        lastAppliedEventNumber: undefined,
        unappliedCount: 1,
        minUnappliedNumber: 1,
        wouldBecomeStatus: PRN_STATUS.DELETED
      }
    ])
  })
})

describe('reconcileStalePrnProjections over lagging secondaries', () => {
  const buildLaggingFixtures = () => {
    const prnStores = createLaggingStores()
    const ledgerStores = createLaggingStores()
    const checkpointStores = createLaggingStores()
    const ledgerRepository = createInMemoryLedgerRepository([], ledgerStores)()
    const checkpointsRepository =
      createInMemoryPrnLedgerCheckpointsRepository(checkpointStores)()
    return {
      prnStores,
      ledgerStores,
      checkpointStores,
      /** @param {WasteBalanceLedgerId} ledgerId */
      storedCheckpointOf: async (ledgerId) => {
        await checkpointStores.settled()
        return checkpointOf(checkpointsRepository, ledgerId)
      },
      fixtures: {
        prnRepository: createInMemoryPackagingRecyclingNotesRepository(
          [],
          [],
          prnStores
        )(stubLogger()),
        checkpointsRepository,
        ledgerRepository,
        service: createWasteBalanceService(ledgerRepository)
      }
    }
  }

  base(
    'checks a ledger the seed has just listed before the secondary shows it',
    async () => {
      const { prnStores, ledgerStores, storedCheckpointOf, fixtures } =
        buildLaggingFixtures()
      const ids = buildAccreditationKeys()
      await seedDriftingPrn(fixtures, ids)
      await ledgerStores.settled()
      await prnStores.settled()

      const justListed = await seedLedgerCheckpoints(fixtures)
      const result = await reconcileStalePrnProjections(fixtures, justListed)

      expect(result).toMatchObject({
        ledgers: 1,
        moved: 1,
        checked: 1,
        repaired: 1
      })
      expect(await storedCheckpointOf(ledgerOf(ids))).toBe(3)
    }
  )

  base(
    'keeps the checkpoint while a PRN has not reached the secondary, and repairs it on the next sweep',
    async () => {
      const {
        prnStores,
        ledgerStores,
        checkpointStores,
        storedCheckpointOf,
        fixtures
      } = buildLaggingFixtures()
      const { prnRepository } = fixtures
      const ids = buildAccreditationKeys()
      const created = await seedDriftingPrn(fixtures, ids)
      await ledgerStores.settled()
      await checkpointStores.settled()

      const beforeItArrives = await reconcileStalePrnProjections(fixtures)

      expect(beforeItArrives).toMatchObject({
        checked: 1,
        notFound: 1,
        repaired: 0
      })
      expect(await storedCheckpointOf(ledgerOf(ids))).toBe(0)

      await prnStores.settled()
      const afterItArrives = await reconcileStalePrnProjections(fixtures)

      expect(afterItArrives).toMatchObject({
        checked: 1,
        notFound: 0,
        repaired: 1
      })
      expect(await storedCheckpointOf(ledgerOf(ids))).toBe(3)
      await prnStores.settled()
      const stored = await prnRepository.findById(created.id)
      expect(stored?.status.currentStatus).toBe(
        PRN_STATUS.AWAITING_CANCELLATION
      )
    }
  )

  base(
    'keeps the checkpoint when the secondary serves a PRN as it was before its repair',
    async () => {
      const {
        prnStores,
        ledgerStores,
        checkpointStores,
        storedCheckpointOf,
        fixtures
      } = buildLaggingFixtures()
      const { prnRepository } = fixtures
      const ids = buildAccreditationKeys()
      const created = await seedDriftingPrn(fixtures, ids)
      await ledgerStores.settled()
      await checkpointStores.settled()
      await prnStores.settled()
      await prnRepository.updateWatermark({
        id: created.id,
        version: created.version,
        lastAppliedEventNumber: 3
      })

      const fromStaleCopy = await reconcileStalePrnProjections(fixtures)

      expect(fromStaleCopy).toMatchObject({ repaired: 0, stillDrifting: 1 })
      expect(await storedCheckpointOf(ledgerOf(ids))).toBe(0)

      await prnStores.settled()
      const fromCaughtUpCopy = await reconcileStalePrnProjections(fixtures)

      expect(fromCaughtUpCopy).toMatchObject({ checked: 1, drifting: 0 })
      expect(await storedCheckpointOf(ledgerOf(ids))).toBe(3)
    }
  )

  base(
    'repairs a PRN when the secondary serving its events is behind the one that named it',
    async () => {
      const {
        prnStores,
        ledgerStores,
        checkpointStores,
        storedCheckpointOf,
        fixtures
      } = buildLaggingFixtures()
      const { prnRepository, ledgerRepository } = fixtures
      const ids = buildAccreditationKeys()
      const created = await seedDriftingPrn(fixtures, ids)
      await ledgerStores.settled()
      await checkpointStores.settled()
      await prnStores.settled()

      const result = await reconcileStalePrnProjections({
        ...fixtures,
        service: createWasteBalanceService(
          withNoteEventsLagging(ledgerRepository, 2)
        )
      })

      expect(result).toMatchObject({ checked: 1, repaired: 1 })
      await prnStores.settled()
      const stored = await prnRepository.findById(created.id)
      expect(stored?.status.currentStatus).toBe(
        PRN_STATUS.AWAITING_CANCELLATION
      )
      expect(await storedCheckpointOf(ledgerOf(ids))).toBe(3)
    }
  )
})
