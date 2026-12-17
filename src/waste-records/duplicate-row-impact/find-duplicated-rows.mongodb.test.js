import { describe, expect, vi } from 'vitest'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient, MongoServerError, ObjectId } from 'mongodb'

import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { WASTE_RECORD_TYPE } from '../domain/model.js'
import {
  SUMMARY_LOG_ROW_STATES_COLLECTION_NAME,
  ensureSummaryLogRowStatesCollection
} from '../repository/mongodb.js'
import { ONE_STATE_PER_ROW_INDEX_NAME } from '../repository/one-state-per-row-index.js'
import { findDuplicatedRows } from './find-duplicated-rows.mongodb.js'

/** @import { Db } from 'mongodb' */
/** @import { TestAPI } from 'vitest' */

const it = /** @type {TestAPI<{ database: Db }>} */ (
  mongoIt.extend({
    database: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      const database = client.db('find-duplicated-rows')
      await database.dropDatabase()
      await use(database)
      await client.close()
    }
  })
)

const LEDGER = {
  organisationNumber: '500001',
  registrationNumber: 'R25SR500001',
  accreditationNumber: 'A25SR500001',
  year: 2026
}

const CLASSIFICATION = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [],
  transactionAmount: 0
}

/**
 * A fresh document id that says it was written at the time given.
 *
 * @param {Date} writtenAt
 */
const idWrittenAt = (writtenAt) =>
  ObjectId.createFromHexString(
    ObjectId.createFromTime(writtenAt.getTime() / 1000)
      .toHexString()
      .slice(0, 8) + new ObjectId().toHexString().slice(8)
  )

/**
 * @param {Date} writtenAt
 * @param {Record<string, unknown>} fields
 */
const storedState = (writtenAt, fields) => ({
  _id: idWrittenAt(writtenAt),
  ...LEDGER,
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  rowId: 'row-1',
  contentHash: new ObjectId().toHexString(),
  processingType: 'REPROCESSOR_INPUT',
  data: { TONNAGE_RECEIVED_FOR_RECYCLING: 10 },
  classification: CLASSIFICATION,
  summaryLogIds: ['file-1'],
  ...fields
})

/**
 * Stores the documents, then sets the collection up as the server does at
 * start, which leaves the index refusing new duplicates but not unique.
 *
 * @param {Db} database
 * @param {object[]} documents
 */
const seed = async (database, documents) => {
  await database
    .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
    .insertMany(documents)
  await ensureSummaryLogRowStatesCollection(database)
}

/** @param {Db} database */
const indexes = (database) =>
  database.collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME).indexes()

const JULY_1 = new Date('2026-07-01T10:00:00Z')
const JULY_8 = new Date('2026-07-08T03:00:00Z')

describe('findDuplicatedRows', () => {
  it('finds nothing, and leaves the index not unique, when no row holds two states any more', async ({
    database
  }) => {
    const kept = storedState(JULY_1, {})
    const removed = storedState(JULY_8, {})
    await seed(database, [kept, removed])
    await database
      .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
      .deleteOne({ _id: removed._id })
    const before = await indexes(database)

    expect(await findDuplicatedRows(database)).toEqual({
      rows: [],
      complete: true
    })
    expect(await indexes(database)).toEqual(before)
    expect(
      before.find(({ name }) => name === ONE_STATE_PER_ROW_INDEX_NAME)
    ).not.toHaveProperty('unique')
  })

  it('gives each row holding more than one state under one summary log, with the states and when each was written', async ({
    database
  }) => {
    const live = storedState(JULY_1, { summaryLogIds: ['file-0', 'file-1'] })
    const extra = storedState(JULY_8, {
      classification: {
        ...CLASSIFICATION,
        reasons: [{ code: 'MISSING_REQUIRED_FIELD' }]
      }
    })
    const single = storedState(JULY_1, { rowId: 'row-2' })
    await seed(database, [live, extra, single])
    const before = await indexes(database)

    const { rows, complete } = await findDuplicatedRows(database)

    expect(complete).toBe(true)
    expect(rows).toEqual([
      {
        fileId: 'file-1',
        ledgerId: LEDGER,
        wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
        rowId: 'row-1',
        states: [
          {
            id: live._id.toHexString(),
            writtenAt: JULY_1,
            processingType: 'REPROCESSOR_INPUT',
            data: live.data,
            classification: live.classification
          },
          {
            id: extra._id.toHexString(),
            writtenAt: JULY_8,
            processingType: 'REPROCESSOR_INPUT',
            data: extra.data,
            classification: extra.classification
          }
        ]
      }
    ])
    expect(await indexes(database)).toEqual(before)
  })

  it('gives a pair of states once for each summary log they share, and keeps a link', async ({
    database
  }) => {
    const link = {
      year: 2025,
      rowId: 'old',
      rowStateId: 'x',
      suppliedFields: []
    }
    await seed(database, [
      storedState(JULY_1, { summaryLogIds: ['file-1', 'file-2'], link }),
      storedState(JULY_8, {
        summaryLogIds: ['file-1', 'file-2'],
        data: { TONNAGE_RECEIVED_FOR_RECYCLING: 11 }
      })
    ])

    const { rows } = await findDuplicatedRows(database)

    expect(rows.map(({ fileId }) => fileId)).toEqual(['file-1', 'file-2'])
    expect(rows[0].states[0].link).toEqual(link)
  })

  it('tells a row apart by its ledger, type and id', async ({ database }) => {
    await seed(database, [
      storedState(JULY_1, {}),
      storedState(JULY_8, { data: { TONNAGE_RECEIVED_FOR_RECYCLING: 2 } }),
      storedState(JULY_1, { wasteRecordType: WASTE_RECORD_TYPE.SENT_ON }),
      storedState(JULY_1, { accreditationNumber: null }),
      storedState(JULY_1, { year: 2025 })
    ])

    const { rows } = await findDuplicatedRows(database)

    expect(rows).toHaveLength(1)
    expect(rows[0].states).toHaveLength(2)
  })

  it('says the rows are incomplete when MongoDB cuts its list of duplicates short', async ({
    database
  }) => {
    const live = storedState(JULY_1, {})
    const extra = storedState(JULY_8, {})
    await seed(database, [live, extra])
    // MongoDB 7 gives this message, with the list it kept, once the documents
    // breaking uniqueness fill a fixed share of a response. Seeding that many
    // would take hundreds of thousands of documents.
    vi.spyOn(database, 'command').mockRejectedValueOnce(
      new MongoServerError({
        ok: 0,
        codeName: 'CannotConvertIndexToUnique',
        errmsg:
          'Cannot convert the index to unique. Too many conflicting documents were detected. Please resolve them and rerun collMod.',
        violations: [{ ids: [live._id, extra._id] }]
      })
    )

    const { rows, complete } = await findDuplicatedRows(database)

    expect(complete).toBe(false)
    expect(rows).toHaveLength(1)
  })

  it('fails, without reading any state, when the collection has no one-state-per-row index', async ({
    database
  }) => {
    await database
      .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
      .insertOne(storedState(JULY_1, {}))

    await expect(findDuplicatedRows(database)).rejects.toMatchObject({
      codeName: 'IndexNotFound'
    })
  })
})
