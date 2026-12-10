import { describe, expect } from 'vitest'
import { MongoClient } from 'mongodb'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { createMockDb } from '#test/mock-db.js'
import { invalidArg } from '#test/type-helpers.js'
import {
  buildOrsIdCorrection,
  buildPendingCorrection
} from './contract/test-data.js'
import {
  createMongoOrsIdCorrectionsRepository,
  ORS_ID_CORRECTIONS_COLLECTION_NAME
} from './mongodb.js'
import { testOrsIdCorrectionsRepositoryContract } from './port.contract.js'

/** @import { OrsIdCorrectionsRepository } from './port.js' */

/**
 * @typedef {{
 *   mongoClient: MongoClient
 *   orsIdCorrectionsRepository: () => OrsIdCorrectionsRepository
 * }} Fixtures
 */

const it = /** @type {import('vitest').TestAPI<Fixtures>} */ (
  mongoIt.extend({
    mongoClient: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      await use(client)
      await client.close()
    },
    orsIdCorrectionsRepository: async ({ mongoClient }, use) => {
      const createRepository = await createMongoOrsIdCorrectionsRepository(
        mongoClient.db('epr-backend')
      )
      await use(() => createRepository(invalidArg(null)))
    }
  })
)

describe('MongoDB ORS ID corrections repository', () => {
  testOrsIdCorrectionsRepositoryContract(it)

  it('refuses a second document for the same registration', async ({
    mongoClient,
    orsIdCorrectionsRepository
  }) => {
    orsIdCorrectionsRepository()
    const collection = mongoClient
      .db('epr-backend')
      .collection(ORS_ID_CORRECTIONS_COLLECTION_NAME)
    const correction = buildOrsIdCorrection({
      registrationNumber: toRegistrationNumber('R27EXUNIQUEINDEX')
    })
    await collection.insertOne({ ...correction })

    await expect(collection.insertOne({ ...correction })).rejects.toThrow(
      /duplicate key/
    )
  })

  it('never lets a stored field that a correction does not hold reach the domain', async ({
    mongoClient,
    orsIdCorrectionsRepository
  }) => {
    const repository = orsIdCorrectionsRepository()
    const correction = buildOrsIdCorrection({
      registrationNumber: toRegistrationNumber('R27EXEXTRAFIELDS')
    })
    await mongoClient
      .db('epr-backend')
      .collection(ORS_ID_CORRECTIONS_COLLECTION_NAME)
      .insertOne({
        ...correction,
        note: 'Not part of a correction',
        changes: correction.changes.map((change) => ({
          ...change,
          siteName: 'Example Reprocessing Ltd',
          copy: { ...change.copy, orsId: '002' }
        })),
        request: {
          ...correction.request,
          sentTo: 'registration service',
          pairs: correction.request.pairs.map((pair) => ({ ...pair, note: 1 }))
        },
        result: {
          pairs: correction.result.pairs.map((pair) => ({
            ...pair,
            siteName: 'Example Reprocessing Ltd'
          })),
          released: correction.result.released,
          warnings: correction.result.warnings.map((warning) => ({
            ...warning,
            seen: true
          })),
          applications: correction.result.applications.map((application) => ({
            ...application,
            status: 'submitted'
          })),
          changed: true
        }
      })

    expect(await repository.find(correction)).toStrictEqual(correction)
  })

  it('passes on a failure to create that is not a duplicate', async () => {
    const createRepository = await createMongoOrsIdCorrectionsRepository(
      createMockDb({
        insertOne: async () => {
          throw new Error('The connection was lost')
        }
      })
    )

    await expect(
      createRepository(invalidArg(null)).create(buildPendingCorrection())
    ).rejects.toThrow('The connection was lost')
  })
})
