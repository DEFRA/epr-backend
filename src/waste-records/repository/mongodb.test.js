import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoBulkWriteError, MongoClient, MongoServerError } from 'mongodb'
import { MongoMemoryReplSet } from 'mongodb-memory-server'

import { logger } from '#common/helpers/logging/logger.js'
import { WASTE_RECORD_TYPE } from '#waste-records/domain/model.js'
import { recordKey } from '#waste-records/domain/record-key.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { ROW_OUTCOME } from '#summary-logs/domain/table-schemas/validation-pipeline.js'
import { projectSummaryLogRowState } from '#summary-logs/application/project-summary-log-row-state.js'
import { classifyRecordChanges } from '#summary-logs/application/classify-record-changes.js'
import { RECORD_CHANGE } from '#summary-logs/application/record-change.js'

import {
  createMongoSummaryLogRowStatesRepository,
  ensureSummaryLogRowStatesCollection,
  SUMMARY_LOG_ROW_STATES_COLLECTION_NAME
} from './mongodb.js'
import { SummaryLogRowStateConflictError } from './port.js'
import { testSummaryLogRowStatesRepositoryContract } from './port.contract.js'
import {
  buildSummaryLogRowStateEntry,
  CONCURRENT_WRITERS,
  DEFAULT_LEDGER_ID
} from './test-data.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { tableSchemasOf } from '#summary-logs/domain/table-schemas/index.js'
import { toYear } from '#common/helpers/dates/year.js'

const DATABASE_NAME = 'epr-backend'

const it = mongoIt.extend({
  mongoClient: async (/** @type {*} */ { db }, use) => {
    const client = await MongoClient.connect(db)
    await use(client)
    await client.close()
  },

  monitoredClient: async (/** @type {*} */ { db }, use) => {
    const client = new MongoClient(db, { monitorCommands: true })
    await client.connect()
    await use(client)
    await client.close()
  },

  summaryLogRowStatesCollection: async (
    /** @type {*} */ { mongoClient },
    use
  ) => {
    const database = mongoClient.db(DATABASE_NAME)
    await ensureSummaryLogRowStatesCollection(database)
    await use(database.collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME))
  },

  summaryLogRowStatesRepository: async (
    /** @type {*} */ { mongoClient },
    use
  ) => {
    const database = mongoClient.db(DATABASE_NAME)
    await database
      .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
      .deleteMany({})
    const factory = await createMongoSummaryLogRowStatesRepository(database)
    await use(factory)
  }
})

const indexKeyFor = (indexes, name) =>
  indexes.find((idx) => idx.name === name)?.key

describe('ensureSummaryLogRowStatesCollection', () => {
  beforeEach(async (/** @type {*} */ { mongoClient }) => {
    await mongoClient
      .db(DATABASE_NAME)
      .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
      .deleteMany({})
  })

  it('creates the membership multikey index in _id order', async (/** @type {*} */ {
    summaryLogRowStatesCollection
  }) => {
    const indexes = await summaryLogRowStatesCollection.indexes()

    expect(indexKeyFor(indexes, 'summary_log_membership_by_id')).toStrictEqual({
      summaryLogIds: 1,
      _id: 1
    })
  })

  it('drops the membership index without _id, which the _id-ordered one covers', async (/** @type {*} */ {
    mongoClient
  }) => {
    const database = mongoClient.db(DATABASE_NAME)
    const collection = database.collection(
      SUMMARY_LOG_ROW_STATES_COLLECTION_NAME
    )
    await collection.createIndex(
      { summaryLogIds: 1 },
      { name: 'summary_log_membership' }
    )

    await ensureSummaryLogRowStatesCollection(database)

    const names = (await collection.indexes()).map(({ name }) => name)
    expect(names).not.toContain('summary_log_membership')
  })

  it('drops the row-history indexes, which no read uses', async (/** @type {*} */ {
    mongoClient
  }) => {
    const database = mongoClient.db(DATABASE_NAME)
    const collection = database.collection(
      SUMMARY_LOG_ROW_STATES_COLLECTION_NAME
    )
    await collection.createIndex(
      { organisationId: 1, registrationId: 1, rowId: 1, wasteRecordType: 1 },
      { name: 'row_history' }
    )
    await collection.createIndex(
      {
        organisationNumber: 1,
        registrationNumber: 1,
        rowId: 1,
        wasteRecordType: 1
      },
      { name: 'row_history_by_number' }
    )

    await ensureSummaryLogRowStatesCollection(database)

    const names = (await collection.indexes()).map(({ name }) => name)
    expect(names).not.toContain('row_history')
    expect(names).not.toContain('row_history_by_number')
  })

  it('creates a unique summary-log-row-state identity index', async (/** @type {*} */ {
    summaryLogRowStatesCollection
  }) => {
    const indexes = await summaryLogRowStatesCollection.indexes()
    expect(
      indexKeyFor(indexes, 'summary_log_row_state_identity_by_year')
    ).toEqual({
      organisationNumber: 1,
      registrationNumber: 1,
      accreditationNumber: 1,
      year: 1,
      rowId: 1,
      wasteRecordType: 1,
      contentHash: 1
    })
    expect(
      indexes.find(
        (idx) => idx.name === 'summary_log_row_state_identity_by_year'
      )?.unique
    ).toBe(true)
  })

  it('drops the identity index without the year, so identical rows of two years are both stored', async (/** @type {*} */ {
    mongoClient,
    summaryLogRowStatesCollection,
    summaryLogRowStatesRepository
  }) => {
    const repository = summaryLogRowStatesRepository()
    await summaryLogRowStatesCollection.createIndex(
      {
        organisationNumber: 1,
        registrationNumber: 1,
        accreditationNumber: 1,
        rowId: 1,
        wasteRecordType: 1,
        contentHash: 1
      },
      { name: 'summary_log_row_state_identity_by_number', unique: true }
    )

    await ensureSummaryLogRowStatesCollection(mongoClient.db(DATABASE_NAME))
    const entry = buildSummaryLogRowStateEntry()
    const ledger2026 = {
      ...DEFAULT_LEDGER_ID,
      accreditationNumber: null,
      year: toYear(2026)
    }
    await repository.upsertSummaryLogRowStates(
      ledger2026,
      [entry],
      toSummaryLogFileId('log-2026')
    )
    await repository.upsertSummaryLogRowStates(
      { ...ledger2026, year: toYear(2027) },
      [entry],
      toSummaryLogFileId('log-2027')
    )

    const names = (await summaryLogRowStatesCollection.indexes()).map(
      ({ name }) => name
    )
    expect(names).not.toContain('summary_log_row_state_identity_by_number')
    expect(await summaryLogRowStatesCollection.countDocuments()).toBe(2)
  })

  it('drops the id-keyed identity index it replaces', async (/** @type {*} */ {
    mongoClient,
    summaryLogRowStatesCollection
  }) => {
    await summaryLogRowStatesCollection.createIndex(
      { organisationId: 1, registrationId: 1, rowId: 1, contentHash: 1 },
      { name: 'summary_log_row_state_identity', unique: true }
    )

    await ensureSummaryLogRowStatesCollection(mongoClient.db(DATABASE_NAME))

    const names = (await summaryLogRowStatesCollection.indexes()).map(
      ({ name }) => name
    )
    expect(names).not.toContain('summary_log_row_state_identity')
  })

  it('is safe to call multiple times', async (/** @type {*} */ {
    mongoClient
  }) => {
    const database = mongoClient.db(DATABASE_NAME)
    await ensureSummaryLogRowStatesCollection(database)
    await expect(
      ensureSummaryLogRowStatesCollection(database)
    ).resolves.toBeDefined()
  })
})

describe('summary-log row states repository - mongodb implementation', () => {
  it('exposes the row-state port surface', async (/** @type {*} */ {
    mongoClient
  }) => {
    const database = mongoClient.db(DATABASE_NAME)
    const repository = (
      await createMongoSummaryLogRowStatesRepository(database)
    )()
    expect(repository.upsertSummaryLogRowStates).toBeTypeOf('function')
    expect(repository.findWasteRecordStatesForSummaryLog).toBeTypeOf('function')
  })

  describe('row-state repository contract', () => {
    testSummaryLogRowStatesRepositoryContract(it)
  })

  it('stores an unlinked row under the content hash it had before rows could link years', async (/** @type {*} */ {
    summaryLogRowStatesRepository,
    summaryLogRowStatesCollection
  }) => {
    await summaryLogRowStatesRepository().upsertSummaryLogRowStates(
      DEFAULT_LEDGER_ID,
      [
        {
          rowId: 'row-1',
          wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
          processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
          data: { supplierName: 'Acme', tonnage: 10 },
          classification: {
            outcome: ROW_OUTCOME.INCLUDED,
            reasons: [],
            transactionAmount: 10
          }
        }
      ],
      'log-1'
    )

    const [{ contentHash }] = await summaryLogRowStatesCollection
      .find({ organisationNumber: DEFAULT_LEDGER_ID.organisationNumber })
      .toArray()
    expect(contentHash).toBe(
      'eb6964da314dd5c7f7b60e5b5af8c2ef4b197a0bfc92a13811deda1c7d8ea622'
    )
  })

  describe('concurrent same-ledger writes', () => {
    it('collapses concurrent identical submissions into a single document with all memberships accreted', async (/** @type {*} */ {
      summaryLogRowStatesRepository
    }) => {
      const repository = summaryLogRowStatesRepository()
      const entry = buildSummaryLogRowStateEntry()
      const summaryLogIds = Array.from(
        { length: CONCURRENT_WRITERS },
        (_, i) => `log-${i}`
      )

      await Promise.all(
        summaryLogIds.map((summaryLogId) =>
          repository.upsertSummaryLogRowStates(
            DEFAULT_LEDGER_ID,
            [entry],
            summaryLogId
          )
        )
      )

      const [first, ...rest] = await Promise.all(
        summaryLogIds.map((summaryLogId) =>
          repository.findRowStatesForSummaryLogFile(
            DEFAULT_LEDGER_ID.organisationNumber,
            DEFAULT_LEDGER_ID.registrationNumber,
            summaryLogId
          )
        )
      )
      expect(first).toHaveLength(1)
      expect(rest.flat().map(({ id }) => id)).toEqual(
        rest.map(() => first[0].id)
      )
      expect([...first[0].summaryLogIds].sort()).toEqual(
        [...summaryLogIds].sort()
      )
    })

    it('keeps a concurrently-redelivered submission to a single summary-log-row-state row', async (/** @type {*} */ {
      summaryLogRowStatesRepository
    }) => {
      const repository = summaryLogRowStatesRepository()
      const entry = buildSummaryLogRowStateEntry()

      await Promise.all(
        Array.from({ length: CONCURRENT_WRITERS }, () =>
          repository.upsertSummaryLogRowStates(
            DEFAULT_LEDGER_ID,
            [entry],
            'log-1'
          )
        )
      )

      const history = await repository.findRowStatesForSummaryLogFile(
        DEFAULT_LEDGER_ID.organisationNumber,
        DEFAULT_LEDGER_ID.registrationNumber,
        'log-1'
      )
      expect(history).toHaveLength(1)
      expect(history[0].summaryLogIds).toEqual(['log-1'])

      const committed = await repository.findWasteRecordStatesForSummaryLog(
        DEFAULT_LEDGER_ID,
        'log-1'
      )
      expect(committed).toHaveLength(1)
      expect(committed[0].rowId).toBe('row-1')
    })

    // MongoDB checks unique indexes in the order they were built, and retries
    // a racing upsert only when the index that refused it is the one its
    // filter names. Rebuilding the identity index puts the one-state-per-row
    // index ahead of it, so that index refuses the racing copies of an
    // identical state.
    it('accepts concurrent redeliveries of one state after the identity index is rebuilt', async (/** @type {*} */ {
      mongoClient
    }) => {
      const database = mongoClient.db('identity-index-rebuilt')
      await database.dropDatabase()
      const collection = await ensureSummaryLogRowStatesCollection(database)
      await collection.dropIndex('summary_log_row_state_identity_by_year')
      const repository = (
        await createMongoSummaryLogRowStatesRepository(database)
      )()
      const rowIds = Array.from({ length: 10 }, (_, round) => `row-${round}`)

      for (const rowId of rowIds) {
        await Promise.all(
          Array.from({ length: CONCURRENT_WRITERS }, () =>
            repository.upsertSummaryLogRowStates(
              DEFAULT_LEDGER_ID,
              [buildSummaryLogRowStateEntry({ rowId })],
              toSummaryLogFileId('log-1')
            )
          )
        )
      }

      const held = await database
        .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
        .find({ summaryLogIds: 'log-1' })
        .toArray()
      expect(held.map(({ rowId }) => rowId).sort()).toEqual(rowIds.sort())
    })

    it('rethrows a failed write that is not a summary-log-row-state collision', async () => {
      const upstream = new Error('connection lost')
      const stubCollection = {
        createIndex: () => Promise.resolve(),
        dropIndex: () => Promise.resolve(),
        bulkWrite: () => Promise.reject(upstream),
        find: () => ({ toArray: () => Promise.resolve([]) })
      }
      const stubDb = {
        collection: () => stubCollection,
        command: () => Promise.resolve()
      }
      const repository = (
        await createMongoSummaryLogRowStatesRepository(
          /** @type {*} */ (stubDb)
        )
      )()

      await expect(
        repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry()],
          toSummaryLogFileId('log-1')
        )
      ).rejects.toBe(upstream)
    })
  })
})

describe('one state per row in a summary log, held by the database', () => {
  /**
   * A database whose row-state reads miss every write, as a lagging
   * secondary can, while its writes land as usual.
   *
   * @param {import('mongodb').Db} database
   */
  const withReadsThatMissEveryWrite = (database) => {
    const collection = database.collection(
      SUMMARY_LOG_ROW_STATES_COLLECTION_NAME
    )
    const lagging = new Proxy(collection, {
      get: (target, property) =>
        property === 'find'
          ? () => ({ toArray: () => Promise.resolve([]) })
          : Reflect.get(target, property, target)
    })
    return /** @type {import('mongodb').Db} */ (
      /** @type {unknown} */ ({
        collection: () => lagging,
        command: (/** @type {import('mongodb').Document} */ command) =>
          database.command(command)
      })
    )
  }

  it('refuses a second state for a row even when the check before the write misses the first', async (/** @type {*} */ {
    mongoClient,
    summaryLogRowStatesRepository,
    summaryLogRowStatesCollection
  }) => {
    await summaryLogRowStatesRepository().upsertSummaryLogRowStates(
      DEFAULT_LEDGER_ID,
      [
        buildSummaryLogRowStateEntry({ rowId: 'row-1' }),
        buildSummaryLogRowStateEntry({ rowId: 'row-2' })
      ],
      toSummaryLogFileId('log-1')
    )
    const lagging = (
      await createMongoSummaryLogRowStatesRepository(
        withReadsThatMissEveryWrite(mongoClient.db(DATABASE_NAME))
      )
    )()

    const refusal = lagging.upsertSummaryLogRowStates(
      DEFAULT_LEDGER_ID,
      [
        buildSummaryLogRowStateEntry({ rowId: 'row-1' }),
        buildSummaryLogRowStateEntry({
          rowId: 'row-2',
          data: { supplierName: 'Acme', tonnage: 20 }
        })
      ],
      toSummaryLogFileId('log-1')
    )

    await expect(refusal).rejects.toBeInstanceOf(
      SummaryLogRowStateConflictError
    )
    await expect(refusal).rejects.toThrow(
      new SummaryLogRowStateConflictError(toSummaryLogFileId('log-1'), {
        wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
        rowId: 'row-2'
      })
    )

    const held = await summaryLogRowStatesCollection
      .find({ summaryLogIds: 'log-1' })
      .toArray()
    expect(held.map(({ rowId, data }) => [rowId, data.tonnage])).toEqual([
      ['row-1', 10],
      ['row-2', 10]
    ])
  })

  it('reports a write that failed for another reason, even when the same write gave a row a second state', async (/** @type {*} */ {
    mongoClient,
    summaryLogRowStatesRepository,
    summaryLogRowStatesCollection
  }) => {
    await summaryLogRowStatesRepository().upsertSummaryLogRowStates(
      DEFAULT_LEDGER_ID,
      [
        buildSummaryLogRowStateEntry({ rowId: 'row-1' }),
        buildSummaryLogRowStateEntry({ rowId: 'row-2' })
      ],
      toSummaryLogFileId('log-1')
    )
    await summaryLogRowStatesCollection.updateOne(
      { rowId: 'row-1' },
      { $set: { summaryLogIds: 'not a list' } }
    )
    const lagging = (
      await createMongoSummaryLogRowStatesRepository(
        withReadsThatMissEveryWrite(mongoClient.db(DATABASE_NAME))
      )
    )()

    const failure = lagging.upsertSummaryLogRowStates(
      DEFAULT_LEDGER_ID,
      [
        buildSummaryLogRowStateEntry({ rowId: 'row-1' }),
        buildSummaryLogRowStateEntry({
          rowId: 'row-2',
          data: { supplierName: 'Acme', tonnage: 20 }
        })
      ],
      toSummaryLogFileId('log-1')
    )

    await expect(failure).rejects.toBeInstanceOf(MongoBulkWriteError)
    await expect(failure).rejects.not.toBeInstanceOf(
      SummaryLogRowStateConflictError
    )
  })

  describe('as the index is set up', () => {
    const INDEX_NAME = 'one_state_per_row_per_summary_log'

    const heldState = (/** @type {number} */ tonnage) => ({
      ...DEFAULT_LEDGER_ID,
      wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
      rowId: 'row-1',
      contentHash: `hash-${tonnage}`,
      data: { tonnage },
      summaryLogIds: ['log-1']
    })

    const emptyDatabase = async (/** @type {MongoClient} */ mongoClient) => {
      const database = mongoClient.db('one-state-per-row-index-set-up')
      await database.dropDatabase()
      return {
        database,
        collection: database.collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
      }
    }

    const oneStatePerRowIndex = async (
      /** @type {import('mongodb').Collection} */ collection
    ) => (await collection.indexes()).find(({ name }) => name === INDEX_NAME)

    const spyOnLogger = () => ({
      info: vi.spyOn(logger, 'info').mockImplementation(() => undefined),
      warn: vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    })

    const saysUnique = {
      message: `Index ${INDEX_NAME} is unique`,
      event: {
        category: 'database',
        action: 'process_success',
        reference: INDEX_NAME
      }
    }

    const saysBlocked = (/** @type {number} */ cases) => ({
      message: `Index ${INDEX_NAME} refuses new duplicates but is not unique yet. Cases of one row holding more than one state under one summary log: at least ${cases}`,
      event: {
        category: 'database',
        action: 'process_failure',
        reference: INDEX_NAME
      }
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('makes the index unique, and says so, when no row holds two states', async (/** @type {*} */ {
      mongoClient
    }) => {
      const { database, collection } = await emptyDatabase(mongoClient)
      await collection.insertOne(heldState(10))
      const { info, warn } = spyOnLogger()

      await ensureSummaryLogRowStatesCollection(database)

      expect((await oneStatePerRowIndex(collection))?.unique).toBe(true)
      expect(info.mock.calls).toEqual([[saysUnique]])
      expect(warn).not.toHaveBeenCalled()
    })

    it('completes over a row that already holds two states, says so, and refuses every new second state', async (/** @type {*} */ {
      mongoClient
    }) => {
      const { database, collection } = await emptyDatabase(mongoClient)
      await collection.insertMany([heldState(10), heldState(20)])
      const { info, warn } = spyOnLogger()

      const repository = (
        await createMongoSummaryLogRowStatesRepository(
          withReadsThatMissEveryWrite(database)
        )
      )()

      expect(warn.mock.calls).toEqual([[saysBlocked(1)]])
      expect(info).not.toHaveBeenCalled()

      const writeRow2 = (/** @type {number} */ tonnage) =>
        repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [buildSummaryLogRowStateEntry({ rowId: 'row-2', data: { tonnage } })],
          toSummaryLogFileId('log-1')
        )
      await writeRow2(10)
      await expect(writeRow2(20)).rejects.toBeInstanceOf(
        SummaryLogRowStateConflictError
      )
      expect(await collection.countDocuments({ rowId: 'row-2' })).toBe(1)
    })

    it('counts a row once for each summary log it holds two states under', async (/** @type {*} */ {
      mongoClient
    }) => {
      const { database, collection } = await emptyDatabase(mongoClient)
      const summaryLogIds = ['log-1', 'log-2', 'log-3']
      await collection.insertMany([
        { ...heldState(10), summaryLogIds },
        { ...heldState(20), summaryLogIds }
      ])
      const { warn } = spyOnLogger()

      await ensureSummaryLogRowStatesCollection(database)

      expect(warn.mock.calls).toEqual([[saysBlocked(3)]])
    })

    it('makes the index unique at the first set-up after the second state has gone', async (/** @type {*} */ {
      mongoClient
    }) => {
      const { database, collection } = await emptyDatabase(mongoClient)
      await collection.insertMany([heldState(10), heldState(20)])
      const { info, warn } = spyOnLogger()

      await ensureSummaryLogRowStatesCollection(database)
      await ensureSummaryLogRowStatesCollection(database)
      expect(warn).toHaveBeenCalledTimes(2)
      expect((await oneStatePerRowIndex(collection))?.unique).toBeUndefined()

      await collection.deleteOne({ contentHash: 'hash-20' })
      await ensureSummaryLogRowStatesCollection(database)

      expect((await oneStatePerRowIndex(collection))?.unique).toBe(true)
      expect(info.mock.calls).toEqual([[saysUnique]])
    })

    it('leaves an index that is already unique as it is', async (/** @type {*} */ {
      mongoClient
    }) => {
      const { database, collection } = await emptyDatabase(mongoClient)
      const { info } = spyOnLogger()

      await ensureSummaryLogRowStatesCollection(database)
      await ensureSummaryLogRowStatesCollection(database)

      expect((await oneStatePerRowIndex(collection))?.unique).toBe(true)
      expect(info.mock.calls).toEqual([[saysUnique], [saysUnique]])
    })

    it.for([
      { stored: 'one state', tonnages: [10] },
      { stored: 'two states', tonnages: [10, 20] }
    ])(
      'completes for every instance that starts at once over a row with $stored',
      async ({ tonnages }, /** @type {*} */ { mongoClient }) => {
        const { database, collection } = await emptyDatabase(mongoClient)
        await collection.insertMany(tonnages.map(heldState))
        spyOnLogger()

        const outcomes = await Promise.allSettled(
          Array.from({ length: CONCURRENT_WRITERS }, () =>
            ensureSummaryLogRowStatesCollection(database)
          )
        )

        expect(outcomes.filter(({ status }) => status === 'rejected')).toEqual(
          []
        )
      }
    )

    /**
     * A database that answers the first attempts at one step of the set-up
     * with these errors, and passes every other command on.
     *
     * @param {import('mongodb').Db} database
     * @param {'prepareUnique' | 'unique'} step
     * @param {MongoServerError[]} errors
     */
    const withFailedSteps = (database, step, errors) => {
      const remaining = [...errors]
      return /** @type {import('mongodb').Db} */ (
        /** @type {unknown} */ ({
          collection: (/** @type {string} */ name) => database.collection(name),
          command: async (
            /** @type {import('mongodb').Document} */ command
          ) => {
            const error = command.index[step] ? remaining.shift() : undefined
            if (error) {
              throw error
            }
            return database.command(command)
          }
        })
      )
    }

    const modifiedByAnotherInstance = () =>
      new MongoServerError({
        code: 125,
        codeName: 'CommandFailed',
        message: 'The index was modified by another thread.'
      })

    it('tries again when another instance changes the index first', async (/** @type {*} */ {
      mongoClient
    }) => {
      const { database, collection } = await emptyDatabase(mongoClient)
      const { info } = spyOnLogger()

      await ensureSummaryLogRowStatesCollection(
        withFailedSteps(database, 'unique', [modifiedByAnotherInstance()])
      )

      expect((await oneStatePerRowIndex(collection))?.unique).toBe(true)
      expect(info.mock.calls).toEqual([[saysUnique]])
    })

    it('completes when the second attempt finds a row that holds two states, and says so', async (/** @type {*} */ {
      mongoClient
    }) => {
      const { database, collection } = await emptyDatabase(mongoClient)
      await collection.insertMany([heldState(10), heldState(20)])
      const { info, warn } = spyOnLogger()

      await ensureSummaryLogRowStatesCollection(
        withFailedSteps(database, 'unique', [modifiedByAnotherInstance()])
      )

      expect(warn.mock.calls).toEqual([[saysBlocked(1)]])
      expect(info).not.toHaveBeenCalled()
    })

    it.for([
      { failing: 'prepared', step: /** @type {const} */ ('prepareUnique') },
      { failing: 'made unique', step: /** @type {const} */ ('unique') }
    ])(
      'fails when the index cannot be $failing for any other reason',
      async ({ step }, /** @type {*} */ { mongoClient }) => {
        const { database } = await emptyDatabase(mongoClient)
        const error = new MongoServerError({
          code: 13,
          codeName: 'Unauthorized',
          message: 'not authorised'
        })

        await expect(
          ensureSummaryLogRowStatesCollection(
            withFailedSteps(database, step, [error])
          )
        ).rejects.toBe(error)
      }
    )

    it.for([
      { change: 'a field fewer', key: { rowId: 1, summaryLogIds: 1 } },
      {
        change: 'the same fields in another order',
        key: {
          summaryLogIds: 1,
          organisationNumber: 1,
          registrationNumber: 1,
          accreditationNumber: 1,
          year: 1,
          wasteRecordType: 1,
          rowId: 1
        }
      }
    ])(
      'fails when the stored index of that name has $change',
      async ({ key }, /** @type {*} */ { mongoClient }) => {
        const { database, collection } = await emptyDatabase(mongoClient)
        await collection.createIndex(
          /** @type {import('mongodb').IndexSpecification} */ (key),
          { name: INDEX_NAME }
        )
        const { info } = spyOnLogger()

        await expect(
          ensureSummaryLogRowStatesCollection(database)
        ).rejects.toThrow(
          `Index ${INDEX_NAME} is stored with a different key. Rename the index whenever its key changes.`
        )
        expect(info).not.toHaveBeenCalled()
        expect((await oneStatePerRowIndex(collection))?.key).toEqual(key)
      }
    )

    it('fails when the index cannot be built', async (/** @type {*} */ {
      mongoClient
    }) => {
      const { database, collection } = await emptyDatabase(mongoClient)
      await collection.insertOne({
        ...heldState(10),
        rowId: ['row-1', 'row-2'],
        summaryLogIds: ['log-1', 'log-2']
      })

      await expect(
        ensureSummaryLogRowStatesCollection(database)
      ).rejects.toMatchObject({ codeName: 'CannotIndexParallelArrays' })
    })
  })
})

describe('write round-trip count', () => {
  const countCommands = async (monitoredClient, run) => {
    let commands = 0
    const onCommand = () => {
      commands += 1
    }
    monitoredClient.on('commandStarted', onCommand)
    await run()
    monitoredClient.off('commandStarted', onCommand)
    return commands
  }

  it('issues a row-count-independent number of write round trips', async (/** @type {*} */ {
    monitoredClient
  }) => {
    const database = monitoredClient.db(DATABASE_NAME)
    await ensureSummaryLogRowStatesCollection(database)
    const collection = database.collection(
      SUMMARY_LOG_ROW_STATES_COLLECTION_NAME
    )
    const repository = (
      await createMongoSummaryLogRowStatesRepository(database)
    )()

    const roundTripsFor = async (rowCount, summaryLogId) => {
      await collection.deleteMany({})
      const entries = Array.from({ length: rowCount }, (_, i) =>
        buildSummaryLogRowStateEntry({ rowId: `row-${i}` })
      )
      return countCommands(monitoredClient, () =>
        repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          entries,
          summaryLogId
        )
      )
    }

    const forOneRow = await roundTripsFor(1, 'log-1')
    const forFiftyRows = await roundTripsFor(50, 'log-50')

    expect(forFiftyRows).toBe(forOneRow)
  })
})

describe('row-state write reads', () => {
  // A standalone server ignores read preference, so only a replica set shows
  // where each read was sent. The driver leaves primary, the default, unstated.
  it('checks the rows a summary log already holds on the primary, where earlier writes have landed', async () => {
    const replicaSet = await MongoMemoryReplSet.create({
      replSet: { count: 1 }
    })
    const client = new MongoClient(replicaSet.getUri(), {
      monitorCommands: true,
      readPreference: 'secondaryPreferred'
    })
    const readPreferences = []
    client.on('commandStarted', ({ commandName, command }) => {
      if (commandName === 'find') {
        readPreferences.push(command.$readPreference?.mode ?? 'primary')
      }
    })

    try {
      await client.connect()
      const database = client.db(DATABASE_NAME)
      await ensureSummaryLogRowStatesCollection(database)
      const repository = (
        await createMongoSummaryLogRowStatesRepository(database)
      )()

      await repository.upsertSummaryLogRowStates(
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry()],
        toSummaryLogFileId('log-1')
      )
    } finally {
      await client.close()
      await replicaSet.stop()
    }

    expect(readPreferences).toEqual(['primary'])
  }, 60_000)
})

describe('negative-zero classification survives the Mongo round-trip', () => {
  /** @type {import('#summary-logs/domain/table-schemas/validation-pipeline.js').OverseasSitesContext} */
  const overseasSites = {}

  /** @type {import('#domain/organisations/accreditation.js').AccreditationValidity} */
  const accreditation = {
    validFrom: '2024-01-01',
    validTo: '2024-12-31',
    timeline: [{ status: 'approved', at: '2023-12-15T00:00:00.000Z' }]
  }

  // A zero-tonnage sent-on debit projects transactionAmount `-0`. MongoDB does
  // not preserve `-0` (it reads back `+0`), so without normalisation the fresh
  // projection never deep-equals its stored copy and the identical resubmission
  // is reported as an endless phantom adjustment.
  /** @type {import('#waste-records/domain/model.js').WasteRecord} */
  const zeroTonnageSentOn = {
    rowId: '5000',
    type: WASTE_RECORD_TYPE.SENT_ON,
    data: {
      processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
      DATE_LOAD_LEFT_SITE: new Date('2024-06-15'),
      TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON: 0
    }
  }

  const tableSchemas = tableSchemasOf(
    toYear(2026),
    PROCESSING_TYPES.REPROCESSOR_INPUT
  )

  /** @type {import('#summary-logs/application/transform-from-summary-log.js').ValidatedWasteRecord} */
  const currentUpload = {
    record: zeroTonnageSentOn,
    outcome: ROW_OUTCOME.INCLUDED,
    tableName: 'SENT_ON_LOADS',
    wasteRecordType: WASTE_RECORD_TYPE.SENT_ON
  }

  it('classifies an identical zero-tonnage sent-on resubmission as unchanged', async (/** @type {*} */ {
    summaryLogRowStatesRepository
  }) => {
    const repository = summaryLogRowStatesRepository()

    // First submission: project and persist the zero-debit sent-on row.
    const entry = projectSummaryLogRowState(zeroTonnageSentOn, {
      tableSchemas,
      accreditation,
      overseasSites
    })
    await repository.upsertSummaryLogRowStates(
      DEFAULT_LEDGER_ID,
      [entry],
      'log-1'
    )

    // Read the submitted state back through Mongo, then compare the identical
    // row's fresh projection against it — exactly what a resubmission does.
    const submitted = await repository.findWasteRecordStatesForSummaryLog(
      DEFAULT_LEDGER_ID,
      'log-1'
    )
    const submittedRowStatesByKey = new Map(
      submitted.map((doc) => [recordKey(doc.wasteRecordType, doc.rowId), doc])
    )

    const changes = classifyRecordChanges({
      wasteRecords: [currentUpload],
      submittedRowStatesByKey,
      classificationContext: { tableSchemas, accreditation, overseasSites }
    })

    expect(changes.get(recordKey(WASTE_RECORD_TYPE.SENT_ON, '5000'))).toBe(
      RECORD_CHANGE.UNCHANGED
    )
  })
})
