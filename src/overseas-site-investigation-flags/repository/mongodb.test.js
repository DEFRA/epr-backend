import { MongoClient } from 'mongodb'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { createMockDb } from '#test/mock-db.js'
import { invalidArg } from '#test/type-helpers.js'
import { buildOverseasSiteInvestigationFlag } from './contract/test-data.js'
import {
  createMongoOverseasSiteInvestigationFlagsRepository,
  OVERSEAS_SITE_INVESTIGATION_FLAGS_COLLECTION_NAME
} from './mongodb.js'
import { testOverseasSiteInvestigationFlagsRepositoryContract } from './port.contract.js'

/** @import { OverseasSiteInvestigationFlagsRepository } from './port.js' */

/**
 * @typedef {{
 *   mongoClient: MongoClient
 *   overseasSiteInvestigationFlagsRepository: () => OverseasSiteInvestigationFlagsRepository
 * }} Fixtures
 */

const it = /** @type {import('vitest').TestAPI<Fixtures>} */ (
  mongoIt.extend({
    mongoClient: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      await use(client)
      await client.close()
    },
    overseasSiteInvestigationFlagsRepository: async ({ mongoClient }, use) => {
      const createRepository =
        await createMongoOverseasSiteInvestigationFlagsRepository(
          mongoClient.db('epr-backend')
        )
      await use(() => createRepository(invalidArg(null)))
    }
  })
)

describe('MongoDB overseas site investigation flags repository', () => {
  testOverseasSiteInvestigationFlagsRepositoryContract(it)

  it('refuses a second document for the same site', async ({
    mongoClient,
    overseasSiteInvestigationFlagsRepository
  }) => {
    overseasSiteInvestigationFlagsRepository()
    const collection = mongoClient
      .db('epr-backend')
      .collection(OVERSEAS_SITE_INVESTIGATION_FLAGS_COLLECTION_NAME)
    const flag = buildOverseasSiteInvestigationFlag({
      registrationNumber: toRegistrationNumber('R26EXUNIQUEINDEX')
    })
    await collection.insertOne({ ...flag })

    await expect(collection.insertOne({ ...flag })).rejects.toThrow(
      /duplicate key/
    )
  })

  it('never lets a stored field that a flag does not hold reach the domain', async ({
    mongoClient,
    overseasSiteInvestigationFlagsRepository
  }) => {
    const repository = overseasSiteInvestigationFlagsRepository()
    const flag = buildOverseasSiteInvestigationFlag({
      registrationNumber: toRegistrationNumber('R26EXFLAGDETAILS')
    })
    await mongoClient
      .db('epr-backend')
      .collection(OVERSEAS_SITE_INVESTIGATION_FLAGS_COLLECTION_NAME)
      .insertOne({
        ...flag,
        site: { name: 'Example Reprocessing Ltd', country: 'Examplestan' }
      })

    const listed = await repository.list()

    expect(
      listed.filter(
        ({ registrationNumber }) =>
          registrationNumber === flag.registrationNumber
      )
    ).toStrictEqual([flag])
  })

  it('passes on a failure to create that is not a duplicate', async () => {
    const createRepository =
      await createMongoOverseasSiteInvestigationFlagsRepository(
        createMockDb({
          insertOne: async () => {
            throw new Error('The connection was lost')
          }
        })
      )

    await expect(
      createRepository(invalidArg(null)).create(
        buildOverseasSiteInvestigationFlag()
      )
    ).rejects.toThrow('The connection was lost')
  })
})
