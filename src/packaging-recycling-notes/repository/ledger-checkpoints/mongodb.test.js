import { randomUUID } from 'node:crypto'

import { describe, expect } from 'vitest'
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

      database: async (/** @type {*} */ { mongoClient }, use) => {
        await use(mongoClient.db(`prn-ledger-checkpoints-${randomUUID()}`))
      },

      checkpointsRepository: async (/** @type {*} */ { database }, use) => {
        const factory =
          await createMongoPrnLedgerCheckpointsRepository(database)
        await use(factory())
      }
    })
  )
)

describe('MongoDB PRN ledger checkpoints repository', () => {
  testPrnLedgerCheckpointsRepositoryContract(it)

  it('keeps one checkpoint per ledger by a unique index', async (/** @type {*} */ {
    database
  }) => {
    await createMongoPrnLedgerCheckpointsRepository(database)

    const indexes = await database
      .collection('prn-ledger-checkpoints')
      .indexes()

    expect(indexes).toContainEqual(
      expect.objectContaining({
        name: 'ledger',
        unique: true,
        key: {
          organisationNumber: 1,
          registrationNumber: 1,
          accreditationNumber: 1,
          year: 1
        }
      })
    )
  })
})
