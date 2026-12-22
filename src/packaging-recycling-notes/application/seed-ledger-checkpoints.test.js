import { randomUUID } from 'node:crypto'

import { describe, expect } from 'vitest'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient } from 'mongodb'

import { PRN_STATUS } from '#packaging-recycling-notes/domain/model.js'
import {
  createMongoPackagingRecyclingNotesRepository,
  COLLECTION_NAME as PACKAGING_RECYCLING_NOTES_COLLECTION_NAME
} from '#packaging-recycling-notes/repository/mongodb.js'
import { createMongoPrnLedgerCheckpointsRepository } from '#packaging-recycling-notes/repository/ledger-checkpoints/mongodb.js'
import {
  buildAccreditationKeys,
  buildAwaitingAuthorisationPrn,
  buildDeletedPrn,
  PRN_YEAR,
  underAccreditation
} from '#packaging-recycling-notes/repository/contract/test-data.js'
import { createMockLogger } from '#test/mock-logger.js'

import { seedLedgerCheckpoints } from './seed-ledger-checkpoints.js'

/**
 * @typedef {import('#packaging-recycling-notes/repository/port.js').PackagingRecyclingNotesRepository} PrnRepository
 * @typedef {import('#packaging-recycling-notes/repository/ledger-checkpoints/port.js').PrnLedgerCheckpointsRepository} CheckpointsRepository
 */

/**
 * @typedef {object} SeedFixtures
 * @property {import('mongodb').Collection} prnCollection
 * @property {PrnRepository} prnRepository
 * @property {CheckpointsRepository} checkpointsRepository
 */

const it = /** @type {import('vitest').TestAPI<SeedFixtures>} */ (
  /** @type {unknown} */ (
    mongoIt.extend({
      mongoClient: async (/** @type {*} */ { db }, use) => {
        const client = await MongoClient.connect(db)
        await use(client)
        await client.close()
      },

      database: async (/** @type {*} */ { mongoClient }, use) => {
        await use(mongoClient.db(`seed-ledger-checkpoints-${randomUUID()}`))
      },

      prnRepository: async (/** @type {*} */ { database }, use) => {
        const factory = await createMongoPackagingRecyclingNotesRepository(
          database,
          []
        )
        await use(factory(createMockLogger()))
      },

      prnCollection: async (/** @type {*} */ { database }, use) => {
        await use(
          database.collection(PACKAGING_RECYCLING_NOTES_COLLECTION_NAME)
        )
      },

      checkpointsRepository: async (/** @type {*} */ { database }, use) => {
        const factory =
          await createMongoPrnLedgerCheckpointsRepository(database)
        await use(factory())
      }
    })
  )
)

describe('seedLedgerCheckpoints', () => {
  it('lists the ledger of every stored PRN once, at checkpoint 0', async ({
    prnRepository,
    checkpointsRepository
  }) => {
    const ids = buildAccreditationKeys()
    const otherIds = buildAccreditationKeys()
    await prnRepository.create(
      buildAwaitingAuthorisationPrn(underAccreditation(ids))
    )
    await prnRepository.create(
      buildAwaitingAuthorisationPrn(underAccreditation(ids))
    )
    await prnRepository.create(buildDeletedPrn(underAccreditation(otherIds)))

    const seeded = await seedLedgerCheckpoints({
      prnRepository,
      checkpointsRepository
    })

    expect(seeded).toHaveLength(2)
    expect(seeded).toEqual(
      expect.arrayContaining([
        { ...ids, year: PRN_YEAR },
        { ...otherIds, year: PRN_YEAR }
      ])
    )
    const checkpoints = await checkpointsRepository.findAll()
    expect(checkpoints).toHaveLength(2)
    expect(checkpoints).toEqual(
      expect.arrayContaining([
        { ledgerId: { ...ids, year: PRN_YEAR }, checkedUpTo: 0 },
        { ledgerId: { ...otherIds, year: PRN_YEAR }, checkedUpTo: 0 }
      ])
    )
  })

  it('keeps the checkpoint of a ledger it has already listed', async ({
    prnRepository,
    checkpointsRepository
  }) => {
    const ids = buildAccreditationKeys()
    await prnRepository.create(
      buildAwaitingAuthorisationPrn(underAccreditation(ids))
    )
    const ledgerId = { ...ids, year: PRN_YEAR }
    await checkpointsRepository.registerLedger(ledgerId)
    await checkpointsRepository.advance(ledgerId, 5)

    const seeded = await seedLedgerCheckpoints({
      prnRepository,
      checkpointsRepository
    })

    expect(seeded).toEqual([ledgerId])
    expect(await checkpointsRepository.findAll()).toEqual([
      { ledgerId, checkedUpTo: 5 }
    ])
  })

  /** @param {ReturnType<typeof buildAccreditationKeys>} ids */
  const storedPrn = (ids) => ({
    organisation: { organisationNumber: ids.organisationNumber },
    registration: { registrationNumber: ids.registrationNumber },
    accreditation: {
      accreditationNumber: ids.accreditationNumber,
      accreditationYear: PRN_YEAR
    },
    status: { currentStatus: PRN_STATUS.AWAITING_AUTHORISATION },
    tonnage: 10
  })

  it.for([
    ['organisation', 'organisation.organisationNumber'],
    ['registration', 'registration.registrationNumber'],
    ['accreditation', 'accreditation.accreditationNumber'],
    ['year', 'accreditation.accreditationYear']
  ])(
    'leaves out a PRN stored with no %s, which names no ledger',
    async (
      [, path],
      { prnCollection, prnRepository, checkpointsRepository }
    ) => {
      const { insertedId } = await prnCollection.insertOne(
        storedPrn(buildAccreditationKeys())
      )
      await prnCollection.updateOne(
        { _id: insertedId },
        { $unset: { [path]: '' } }
      )

      const seeded = await seedLedgerCheckpoints({
        prnRepository,
        checkpointsRepository
      })

      expect(seeded).toEqual([])
      expect(await checkpointsRepository.findAll()).toEqual([])
    }
  )
})
