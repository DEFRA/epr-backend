import { describe } from 'vitest'
import { MongoClient } from 'mongodb'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { invalidArg } from '#test/type-helpers.js'
import { createMongoOverseasSiteMatchDecisionsRepository } from './mongodb.js'
import { testOverseasSiteMatchDecisionsRepositoryContract } from './port.contract.js'

/** @import { OverseasSiteMatchDecisionsRepository } from './port.js' */

/**
 * @typedef {{
 *   mongoClient: MongoClient
 *   overseasSiteMatchDecisionsRepository: () => OverseasSiteMatchDecisionsRepository
 * }} Fixtures
 */

const it = /** @type {import('vitest').TestAPI<Fixtures>} */ (
  mongoIt.extend({
    mongoClient: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      await use(client)
      await client.close()
    },
    overseasSiteMatchDecisionsRepository: async ({ mongoClient }, use) => {
      const createRepository =
        await createMongoOverseasSiteMatchDecisionsRepository(
          mongoClient.db('epr-backend')
        )
      await use(() => createRepository(invalidArg(null)))
    }
  })
)

describe('MongoDB overseas site match decisions repository', () => {
  testOverseasSiteMatchDecisionsRepositoryContract(it)
})
