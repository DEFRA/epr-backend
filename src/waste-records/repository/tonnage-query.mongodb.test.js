import { describe } from 'vitest'
import { MongoClient } from 'mongodb'
import { it as mongoIt } from '#vite/fixtures/mongo.js'

import {
  createMongoSummaryLogRowStatesRepository,
  SUMMARY_LOG_ROW_STATES_COLLECTION_NAME
} from './mongodb.js'
import { testTonnageQueryContract } from './tonnage-query.contract.js'
import { createMongoTonnageQuery } from './tonnage-query.mongodb.js'

const it = mongoIt
  .extend('database', async ({ db }, { onCleanup }) => {
    const client = await MongoClient.connect(db)
    onCleanup(() => client.close())
    const database = client.db('epr-backend')
    await database
      .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
      .deleteMany({})
    return database
  })
  .extend('summaryLogRowStatesRepository', ({ database }) =>
    createMongoSummaryLogRowStatesRepository(database)
  )
  .extend(
    'tonnageQuery',
    ({ database }) =>
      () =>
        createMongoTonnageQuery(database)
  )

describe('tonnage query - mongodb implementation', () => {
  testTonnageQueryContract(it)
})
