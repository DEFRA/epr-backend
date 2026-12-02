import { describe, expect } from 'vitest'
import { MongoClient } from 'mongodb'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { createMockDb } from '#test/mock-db.js'
import { invalidArg } from '#test/type-helpers.js'
import { buildOverseasSiteMatchDecision } from './contract/test-data.js'
import {
  createMongoOverseasSiteMatchDecisionsRepository,
  OVERSEAS_SITE_MATCH_DECISIONS_COLLECTION_NAME
} from './mongodb.js'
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

  it('refuses a second document for the same site', async ({
    mongoClient,
    overseasSiteMatchDecisionsRepository
  }) => {
    overseasSiteMatchDecisionsRepository()
    const collection = mongoClient
      .db('epr-backend')
      .collection(OVERSEAS_SITE_MATCH_DECISIONS_COLLECTION_NAME)
    const decision = buildOverseasSiteMatchDecision({
      registrationNumber: toRegistrationNumber('R26EXUNIQUEINDEX'),
      counterpart: []
    })
    await collection.insertOne({ ...decision })

    await expect(collection.insertOne({ ...decision })).rejects.toThrow(
      /duplicate key/
    )
  })

  it('reads a decision stored without a reason as having an empty one', async ({
    mongoClient,
    overseasSiteMatchDecisionsRepository
  }) => {
    const repository = overseasSiteMatchDecisionsRepository()
    const { reason: _reason, ...withoutReason } =
      buildOverseasSiteMatchDecision({
        registrationNumber: toRegistrationNumber('R26EXNOREASON'),
        counterpart: [
          { year: 2027, applicationReference: 'APP-NO-REASON', siteId: 1 }
        ]
      })
    await mongoClient
      .db('epr-backend')
      .collection(OVERSEAS_SITE_MATCH_DECISIONS_COLLECTION_NAME)
      .insertOne({ ...withoutReason })

    expect(await repository.find(withoutReason)).toEqual({
      ...withoutReason,
      reason: ''
    })
  })

  it('never lets a stored field that a decision does not hold reach the domain', async ({
    mongoClient,
    overseasSiteMatchDecisionsRepository
  }) => {
    const repository = overseasSiteMatchDecisionsRepository()
    const counterpart = [
      { year: 2027, applicationReference: 'APP-DETAILS', siteId: 1 }
    ]
    const decision = buildOverseasSiteMatchDecision({
      registrationNumber: toRegistrationNumber('R26EXDETAILS'),
      counterpart
    })
    const details = {
      name: 'Example Reprocessing Ltd',
      packagingWasteCategory: 'plastic',
      address: { line1: '1 Example Street', country: 'Examplestan' }
    }
    await mongoClient
      .db('epr-backend')
      .collection(OVERSEAS_SITE_MATCH_DECISIONS_COLLECTION_NAME)
      .insertOne({
        ...decision,
        site: details,
        counterpart: counterpart.map((copy) => ({
          ...copy,
          ...details,
          orsId: '004'
        }))
      })

    expect(await repository.find(decision)).toStrictEqual(decision)
  })

  it('passes on a failure to change that is not a duplicate', async () => {
    const createRepository =
      await createMongoOverseasSiteMatchDecisionsRepository(
        createMockDb({
          findOneAndUpdate: async () => {
            throw new Error('The connection was lost')
          }
        })
      )
    const decision = buildOverseasSiteMatchDecision()

    await expect(
      createRepository(invalidArg(null)).change(decision, {
        reason: 'Checked',
        decidedBy: decision.decidedBy,
        decidedAt: decision.decidedAt
      })
    ).rejects.toThrow('The connection was lost')
  })

  it('passes on a failure to create that is not a duplicate', async () => {
    const createRepository =
      await createMongoOverseasSiteMatchDecisionsRepository(
        createMockDb({
          insertOne: async () => {
            throw new Error('The connection was lost')
          }
        })
      )

    await expect(
      createRepository(invalidArg(null)).create(
        buildOverseasSiteMatchDecision()
      )
    ).rejects.toThrow('The connection was lost')
  })
})
