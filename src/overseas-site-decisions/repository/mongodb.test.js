import { describe } from 'vitest'
import { MongoClient } from 'mongodb'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { invalidArg } from '#test/type-helpers.js'
import { createMongoOverseasSiteDecisionsRepository } from './mongodb.js'
import { testOverseasSiteDecisionsRepositoryContract } from './port.contract.js'

/** @import { OverseasSiteDecisionsRepository } from './port.js' */

/**
 * @typedef {{
 *   mongoClient: MongoClient
 *   overseasSiteDecisionsRepository: () => OverseasSiteDecisionsRepository
 * }} Fixtures
 */

const it = /** @type {import('vitest').TestAPI<Fixtures>} */ (
  mongoIt.extend({
    mongoClient: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      await use(client)
      await client.close()
    },
    overseasSiteDecisionsRepository: async ({ mongoClient }, use) => {
      const createRepository = await createMongoOverseasSiteDecisionsRepository(
        mongoClient.db('epr-backend')
      )
      await use(() => createRepository(invalidArg(null)))
    }
  })
)

describe('MongoDB overseas site decisions repository', () => {
  testOverseasSiteDecisionsRepositoryContract(it)
})
