import { describe, beforeEach, expect } from 'vitest'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient } from 'mongodb'
import { config } from '#root/config.js'

import { WASTE_BALANCE_EVENTS_COLLECTION_NAME } from './ledger-collection.js'
import {
  createMongoLedgerRepository,
  ensureLedgerCollection
} from './ledger-mongodb.js'
import { toYear } from '#common/helpers/dates/year.js'
import { LedgerSlotConflictError } from './ledger-port.js'
import {
  buildLedgerEvent,
  buildLedgerId,
  buildPrnCreatedEvent,
  buildPrnIssuedEvent
} from './ledger-test-helpers.js'
import { testLedgerRepositoryContract } from './ledger-port.contract.js'

const DATABASE_NAME = 'epr-backend'

const it = mongoIt.extend({
  mongoClient: async (/** @type {*} */ { db }, use) => {
    const client = await MongoClient.connect(db)
    await use(client)
    await client.close()
  },

  ledgerCollection: async (/** @type {*} */ { mongoClient }, use) => {
    const database = mongoClient.db(DATABASE_NAME)
    await ensureLedgerCollection(database)
    await use(database.collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME))
  },

  ledgerRepository: async (/** @type {*} */ { mongoClient }, use) => {
    const database = mongoClient.db(DATABASE_NAME)
    await database
      .collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME)
      .deleteMany({})
    const factory = await createMongoLedgerRepository(
      database,
      config.get('mongo.eventualConsistency')
    )
    await use(factory)
  }
})

const deferred = () => {
  /** @type {() => void} */
  let settle = () => undefined
  const promise = new Promise((resolve) => {
    settle = () => resolve(undefined)
  })
  return { promise, settle }
}

/**
 * A view of a real database whose `insertMany` waits for `release` before
 * reaching mongod, and which announces when a writer has got that far. Lets a
 * test place two writers past the slot pre-check before either one inserts.
 */
const databaseHoldingInsert = (/** @type {*} */ database, release) => {
  const reached = deferred()

  const view = {
    collection: (/** @type {string} */ name) =>
      new Proxy(database.collection(name), {
        get: (target, property) => {
          if (property === 'insertMany') {
            return async (/** @type {*[]} */ ...args) => {
              reached.settle()
              await release
              return target.insertMany(...args)
            }
          }
          const value = Reflect.get(target, property)
          return typeof value === 'function' ? value.bind(target) : value
        }
      })
  }

  return { view, reachedInsert: reached.promise }
}

/**
 * A view of a real database whose aggregates find the ledger's head as it was
 * at `head`, while anything they look up afterwards sees every event. That is
 * what a query reads when more events land just after it has read the head.
 */
const databaseWithHeadReadAt = (
  /** @type {*} */ database,
  /** @type {number} */ head
) => ({
  collection: (/** @type {string} */ name) =>
    new Proxy(database.collection(name), {
      get: (target, property) => {
        if (property === 'aggregate') {
          return (/** @type {object[]} */ stages) =>
            target.aggregate([
              { $match: { number: { $lte: head } } },
              ...stages
            ])
        }
        const value = Reflect.get(target, property)
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
})

/**
 * A view of a real database that counts the aggregates in flight at once and
 * keeps the most it saw.
 */
const databaseCountingAggregatesInFlight = (/** @type {*} */ database) => {
  let inFlight = 0
  let mostInFlight = 0

  const view = {
    collection: (/** @type {string} */ name) =>
      new Proxy(database.collection(name), {
        get: (target, property) => {
          if (property === 'aggregate') {
            return (/** @type {object[]} */ stages) => ({
              toArray: async () => {
                inFlight += 1
                mostInFlight = Math.max(mostInFlight, inFlight)
                const found = await target.aggregate(stages).toArray()
                inFlight -= 1
                return found
              }
            })
          }
          const value = Reflect.get(target, property)
          return typeof value === 'function' ? value.bind(target) : value
        }
      })
  }

  return { view, mostInFlight: () => mostInFlight }
}

/**
 * A view of a real database that makes `write` land between its first
 * aggregate and the next. That is what a reader sees when the secondary lacks
 * an event on the first read and has it on the second.
 */
const databaseWrittenToAfterFirstRead = (
  /** @type {*} */ database,
  /** @type {() => Promise<void>} */ write
) => {
  let written = false

  return {
    collection: (/** @type {string} */ name) =>
      new Proxy(database.collection(name), {
        get: (target, property) => {
          if (property === 'aggregate') {
            return (/** @type {object[]} */ stages) => ({
              toArray: async () => {
                const found = await target.aggregate(stages).toArray()
                if (!written) {
                  written = true
                  await write()
                }
                return found
              }
            })
          }
          const value = Reflect.get(target, property)
          return typeof value === 'function' ? value.bind(target) : value
        }
      })
  }
}

const indexKeyFor = (indexes, name) =>
  indexes.find((idx) => idx.name === name)?.key

const indexOptionFor = (indexes, name, option) =>
  indexes.find((idx) => idx.name === name)?.[option]

describe('ensureLedgerCollection', () => {
  beforeEach(async (/** @type {*} */ { mongoClient }) => {
    await mongoClient
      .db(DATABASE_NAME)
      .collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME)
      .deleteMany({})
  })

  describe('indexes', () => {
    it('creates the ledger slot unique index on the numbers and year', async (/** @type {*} */ {
      ledgerCollection
    }) => {
      const indexes = await ledgerCollection.indexes()
      expect(indexKeyFor(indexes, 'ledger_slot_by_year')).toEqual({
        registrationNumber: 1,
        accreditationNumber: 1,
        year: 1,
        number: 1
      })
      expect(indexOptionFor(indexes, 'ledger_slot_by_year', 'unique')).toBe(
        true
      )
    })

    it('creates the ledger_kind_latest_by_year index for the latest submission at the head', async (/** @type {*} */ {
      ledgerCollection
    }) => {
      const indexes = await ledgerCollection.indexes()
      expect(indexKeyFor(indexes, 'ledger_kind_latest_by_year')).toEqual({
        registrationNumber: 1,
        accreditationNumber: 1,
        year: 1,
        kind: 1,
        number: -1
      })
    })

    it('creates the prn_watermark_catchup_by_year index for findEventsByPrnIdAfter', async (/** @type {*} */ {
      ledgerCollection
    }) => {
      const indexes = await ledgerCollection.indexes()
      expect(indexKeyFor(indexes, 'prn_watermark_catchup_by_year')).toEqual({
        registrationNumber: 1,
        accreditationNumber: 1,
        year: 1,
        'payload.prnId': 1,
        number: 1
      })
    })

    it('drops the lookup indexes keyed on the numbers without the year', async (/** @type {*} */ {
      mongoClient
    }) => {
      const collection = mongoClient
        .db(DATABASE_NAME)
        .collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME)
      await collection.createIndex(
        { registrationNumber: 1, accreditationNumber: 1, kind: 1, number: -1 },
        { name: 'ledger_kind_latest_by_number' }
      )
      await collection.createIndex(
        {
          registrationNumber: 1,
          accreditationNumber: 1,
          'payload.prnId': 1,
          number: 1
        },
        { name: 'prn_watermark_catchup_by_number' }
      )

      await ensureLedgerCollection(mongoClient.db(DATABASE_NAME))

      const names = (await collection.indexes()).map(({ name }) => name)
      expect(names).not.toContain('ledger_kind_latest_by_number')
      expect(names).not.toContain('prn_watermark_catchup_by_number')
    })

    it('drops the slot index without the year, so a registered-only ledger opens its next year at slot 1', async (/** @type {*} */ {
      mongoClient,
      ledgerRepository
    }) => {
      const repository = ledgerRepository()
      const collection = mongoClient
        .db(DATABASE_NAME)
        .collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME)
      await collection.createIndex(
        { registrationNumber: 1, accreditationNumber: 1, number: 1 },
        { name: 'ledger_slot_by_number', unique: true }
      )

      await ensureLedgerCollection(mongoClient.db(DATABASE_NAME))
      await repository.appendEvents([
        buildLedgerEvent({ accreditationNumber: null, year: toYear(2026) })
      ])
      await repository.appendEvents([
        buildLedgerEvent({ accreditationNumber: null, year: toYear(2027) })
      ])

      const names = (await collection.indexes()).map(({ name }) => name)
      expect(names).not.toContain('ledger_slot_by_number')
    })

    it('drops the indexes keyed on the ids', async (/** @type {*} */ {
      mongoClient
    }) => {
      const collection = mongoClient
        .db(DATABASE_NAME)
        .collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME)
      await collection.createIndex(
        { registrationId: 1, accreditationId: 1, number: 1 },
        { name: 'partition_number', unique: true }
      )
      await collection.createIndex(
        { registrationId: 1, accreditationId: 1, kind: 1, number: -1 },
        { name: 'partition_kind_latest' }
      )
      await collection.createIndex(
        {
          registrationId: 1,
          accreditationId: 1,
          'payload.prnId': 1,
          number: 1
        },
        { name: 'prn_watermark_catchup' }
      )

      await ensureLedgerCollection(mongoClient.db(DATABASE_NAME))

      const names = (await collection.indexes()).map(({ name }) => name)
      expect(names).not.toContain('partition_number')
      expect(names).not.toContain('partition_kind_latest')
      expect(names).not.toContain('prn_watermark_catchup')
    })

    it('creates the kind_number_report index for findLatestSubmittedSummaryLogPerLedger', async (/** @type {*} */ {
      ledgerCollection
    }) => {
      const indexes = await ledgerCollection.indexes()
      expect(indexKeyFor(indexes, 'kind_number_report')).toEqual({
        kind: 1,
        number: -1
      })
    })
  })

  describe('idempotency', () => {
    it('is safe to call multiple times', async (/** @type {*} */ {
      mongoClient
    }) => {
      const database = mongoClient.db(DATABASE_NAME)
      await ensureLedgerCollection(database)
      await expect(ensureLedgerCollection(database)).resolves.toBeDefined()
    })
  })
})

describe('MongoDB ledger repository', () => {
  it('exposes the ledger port surface', async (/** @type {*} */ {
    mongoClient
  }) => {
    const database = mongoClient.db(DATABASE_NAME)
    const repository = (await createMongoLedgerRepository(database))()
    expect(repository.appendEvents).toBeTypeOf('function')
    expect(repository.findLedgerHead).toBeTypeOf('function')
    expect(repository.findEventsByPrnIdAfter).toBeTypeOf('function')
    expect(repository.findAllInLedger).toBeTypeOf('function')
    expect(repository.findLatestSubmittedSummaryLogPerLedger).toBeTypeOf(
      'function'
    )
  })

  describe('ledger repository contract', () => {
    testLedgerRepositoryContract(it)
  })

  describe('reads that state the head they reached', () => {
    it('leaves out a submission that lands after the head is read', async (/** @type {*} */ {
      mongoClient,
      ledgerRepository
    }) => {
      const [first] = await ledgerRepository().appendEvents([
        buildLedgerEvent({ number: 1 }),
        buildLedgerEvent({ number: 2 })
      ])
      const view = databaseWithHeadReadAt(mongoClient.db(DATABASE_NAME), 1)
      const repository = (
        await createMongoLedgerRepository(/** @type {*} */ (view))
      )()

      expect(await repository.findLedgerHead(buildLedgerId())).toEqual({
        version: 1,
        value: { latest: first, latestSubmission: first }
      })
    })

    it("waits for the minimum event to reach the secondary before it returns a note's events", async (/** @type {*} */ {
      mongoClient,
      ledgerRepository
    }) => {
      const writer = ledgerRepository()
      await writer.appendEvents([buildPrnCreatedEvent({ number: 1 })])
      const view = databaseWrittenToAfterFirstRead(
        mongoClient.db(DATABASE_NAME),
        async () => {
          await writer.appendEvents([buildPrnIssuedEvent({ number: 2 })])
        }
      )
      const reader = (
        await createMongoLedgerRepository(/** @type {*} */ (view))
      )()

      const { value: events } = await reader.findEventsByPrnIdAfter(
        buildLedgerId(),
        'prn-1',
        0,
        { minimumVersion: 2 }
      )

      expect(events.map(({ number }) => number)).toEqual([1, 2])
    })
  })

  it('reads the heads of many ledgers fifty at a time, one batch after another', async (/** @type {*} */ {
    mongoClient,
    ledgerRepository
  }) => {
    const ledgerIds = Array.from({ length: 120 }, (_, index) =>
      buildLedgerId({ registrationNumber: `REG-batch-${index}` })
    )
    const writer = ledgerRepository()
    await Promise.all(
      ledgerIds.map((ledgerId) =>
        writer.appendEvents([buildLedgerEvent({ ...ledgerId })])
      )
    )
    const { view, mostInFlight } = databaseCountingAggregatesInFlight(
      mongoClient.db(DATABASE_NAME)
    )
    const reader = (
      await createMongoLedgerRepository(/** @type {*} */ (view))
    )()

    const heads = await reader.findLatestInLedgers(ledgerIds)

    expect(heads).toHaveLength(ledgerIds.length)
    expect(mostInFlight()).toBe(50)
  })

  it('reads a prn-issued event stored without a number', async (/** @type {*} */ {
    mongoClient,
    ledgerRepository
  }) => {
    const event = buildPrnIssuedEvent({
      payload: { prnId: 'prn-1', amount: 50 }
    })
    await mongoClient
      .db(DATABASE_NAME)
      .collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME)
      .insertOne({ ...event })

    expect(await ledgerRepository().findAllInLedger(buildLedgerId())).toEqual({
      version: 1,
      value: [event]
    })
  })

  describe('appendEvents error translation', () => {
    it('rethrows non-conflict MongoDB errors unchanged', async () => {
      const upstream = new Error('connection lost')
      const stubCollection = {
        createIndex: () => Promise.resolve(),
        dropIndex: () => Promise.resolve(),
        findOne: () => Promise.resolve(null),
        insertMany: () => Promise.reject(upstream)
      }
      const stubDb = { collection: () => stubCollection }

      const repository = (
        await createMongoLedgerRepository(/** @type {*} */ (stubDb))
      )()

      await expect(
        repository.appendEvents([buildLedgerEvent({ number: 1 })])
      ).rejects.toBe(upstream)
    })

    it('classifies the loser of a race for the same slot as a slot conflict', async (/** @type {*} */ {
      mongoClient
    }) => {
      const database = mongoClient.db(DATABASE_NAME)
      const collection = database.collection(
        WASTE_BALANCE_EVENTS_COLLECTION_NAME
      )
      await collection.deleteMany({})

      const loserInsert = deferred()
      const { view, reachedInsert } = databaseHoldingInsert(
        database,
        loserInsert.promise
      )

      const winner = (await createMongoLedgerRepository(database))()
      const loser = (
        await createMongoLedgerRepository(/** @type {*} */ (view))
      )()

      // Hold the loser between its slot pre-check and its insert. Both writers
      // then find slot 1 free and claim it, and only the unique index can
      // separate them — which is the collision the pre-check cannot see.
      const contestedSlot = buildLedgerEvent({ number: 1 })
      const losingAppend = loser.appendEvents([contestedSlot])
      await reachedInsert
      await winner.appendEvents([contestedSlot])
      loserInsert.settle()

      const reason = await losingAppend.catch(
        (/** @type {*} */ caught) => caught
      )
      expect(reason).toBeInstanceOf(LedgerSlotConflictError)
      expect(reason).toMatchObject({
        registrationNumber: contestedSlot.registrationNumber,
        accreditationNumber: contestedSlot.accreditationNumber,
        slotNumber: contestedSlot.number
      })

      await expect(collection.countDocuments()).resolves.toBe(1)
    })
  })
})
