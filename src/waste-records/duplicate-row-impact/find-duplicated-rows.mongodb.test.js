import { describe, expect } from 'vitest'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient, ObjectId } from 'mongodb'

import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { WASTE_RECORD_TYPE } from '../domain/model.js'
import {
  SUMMARY_LOG_ROW_STATES_COLLECTION_NAME,
  ensureSummaryLogRowStatesCollection
} from '../repository/mongodb.js'
import { findDuplicatedRows } from './find-duplicated-rows.mongodb.js'

/** @import { Db } from 'mongodb' */

const it = mongoIt.extend({
  database: async (/** @type {*} */ { db }, use) => {
    const client = await MongoClient.connect(db)
    const database = client.db('find-duplicated-rows')
    await database.dropDatabase()
    await use(database)
    await client.close()
  }
})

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
  it('finds nothing, and leaves the unique index as it was, when no row holds two states', async (/** @type {*} */ {
    database
  }) => {
    await seed(database, [storedState(JULY_1, {})])
    const before = await indexes(database)

    expect(await findDuplicatedRows(database)).toEqual([])
    expect(await indexes(database)).toEqual(before)
  })

  it('gives each row holding more than one state under one summary log, with the states and when each was written', async (/** @type {*} */ {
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

    const rows = await findDuplicatedRows(database)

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

  it('gives a pair of states once for each summary log they share, and keeps a link', async (/** @type {*} */ {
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

    const rows = await findDuplicatedRows(database)

    expect(rows.map(({ fileId }) => fileId)).toEqual(['file-1', 'file-2'])
    expect(rows[0].states[0].link).toEqual(link)
  })

  it('tells a row apart by its ledger, type and id', async (/** @type {*} */ {
    database
  }) => {
    await seed(database, [
      storedState(JULY_1, {}),
      storedState(JULY_8, { data: { TONNAGE_RECEIVED_FOR_RECYCLING: 2 } }),
      storedState(JULY_1, { wasteRecordType: WASTE_RECORD_TYPE.SENT_ON }),
      storedState(JULY_1, { accreditationNumber: null }),
      storedState(JULY_1, { year: 2025 })
    ])

    const rows = await findDuplicatedRows(database)

    expect(rows).toHaveLength(1)
    expect(rows[0].states).toHaveLength(2)
  })

  it('fails, without reading any state, when the collection has no one-state-per-row index', async (/** @type {*} */ {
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
