import { randomUUID } from 'node:crypto'

import { describe } from 'vitest'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient } from 'mongodb'

import { createMongoPrnLedgerCheckpointsRepository } from './mongodb.js'
import { testPrnLedgerCheckpointsRepositoryContract } from './port.contract.js'

/** @import { CheckpointsContext } from './port.contract.js' */

const it = /** @type {import('vitest').TestAPI<CheckpointsContext>} */ (
  /** @type {unknown} */ (
    mongoIt.extend({
      mongoClient: async (/** @type {*} */ { db }, use) => {
        const client = await MongoClient.connect(db)
        await use(client)
        await client.close()
      },

      checkpointsRepository: async (/** @type {*} */ { mongoClient }, use) => {
        const factory = await createMongoPrnLedgerCheckpointsRepository(
          mongoClient.db(`prn-ledger-checkpoints-${randomUUID()}`)
        )
        await use(factory())
      }
    })
  )
)

describe('MongoDB PRN ledger checkpoints repository', () => {
  testPrnLedgerCheckpointsRepositoryContract(it)
})
