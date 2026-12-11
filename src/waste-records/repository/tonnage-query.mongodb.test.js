import { describe } from 'vitest'
import {
  DATABASE_NAME,
  it as mongoClientIt
} from '#vite/fixtures/mongo-client.js'

import {
  createMongoSummaryLogRowStatesRepository,
  SUMMARY_LOG_ROW_STATES_COLLECTION_NAME
} from './mongodb.js'
import { testTonnageQueryContract } from './tonnage-query.contract.js'
import { createMongoTonnageQuery } from './tonnage-query.mongodb.js'

const it = mongoClientIt
  .extend('database', async ({ mongoClient }) => {
    const database = mongoClient.db(DATABASE_NAME)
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
