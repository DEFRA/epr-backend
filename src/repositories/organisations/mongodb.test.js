import {
  ACCREDITATION_STATUS,
  ORGANISATION_STATUS,
  REGISTRATION_STATUS
} from '#domain/organisations/model.js'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient, ObjectId } from 'mongodb'
import crypto from 'node:crypto'
import { beforeEach, describe, expect } from 'vitest'
import {
  buildLinkedDefraOrg,
  prepareOrgUpdate,
  createOrganisationBuilders
} from './contract/test-data.js'
import { toStoredOrganisation } from './helpers.js'
import { createOrganisationsRepository } from './mongodb.js'
import { config } from '#root/config.js'
import { testOrganisationsRepositoryContract } from './port.contract.js'
import { createMockDb } from '#test/mock-db.js'
import { createMongoError } from '#test/mongo-error.js'

const { buildOrganisation } = createOrganisationBuilders()

/**
 * @import { OrganisationsRepositoryFactory } from './port.js'
 * @typedef {{ mongoClient: MongoClient, organisationsRepository: OrganisationsRepositoryFactory }} MongoFixtures
 */

const COLLECTION_NAME = 'epr-organisations'
const DATABASE_NAME = 'epr-backend'

const it = /** @type {import('vitest').TestAPI<MongoFixtures>} */ (
  mongoIt.extend({
    mongoClient: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      await use(client)
      await client.close()
    },

    organisationsRepository: async ({ mongoClient }, use) => {
      const database = mongoClient.db(DATABASE_NAME)
      const factory = await createOrganisationsRepository(
        database,
        config.get('mongo.eventualConsistency')
      )
      await use(factory)
    }
  })
)

describe('MongoDB organisations repository', () => {
  beforeEach(
    /** @param {MongoFixtures} fixture */ async ({ mongoClient }) => {
      await mongoClient
        .db(DATABASE_NAME)
        .collection(COLLECTION_NAME)
        .deleteMany({})
    }
  )

  describe('organisations repository contract', () => {
    testOrganisationsRepositoryContract(
      /** @type {import('vitest').TestAPI<MongoFixtures & { laggingStores: { settled: () => Promise<void> } }>} */ (
        it
      )
    )
  })

  describe('MongoDB-specific error handling', () => {
    it('rethrows unexpected database errors during insert', async () => {
      const dbMock = createMockDb({
        createIndex: async () => {},
        insertOne: async () => {
          throw createMongoError('Unexpected database error', { code: 99999 })
        }
      })

      const factory = await createOrganisationsRepository(dbMock)
      const repository = factory()
      const orgData = buildOrganisation()

      await expect(repository.insert(orgData)).rejects.toThrow(
        'Unexpected database error'
      )
    })

    it('converts E11000 from insert on a key other than the id to a curated Boom.conflict', async () => {
      const dbMock = createMockDb({
        insertOne: async () => {
          throw createMongoError('E11000 duplicate key error', {
            code: 11000,
            keyPattern: { 'accreditations.accreditationNumber': 1 }
          })
        }
      })

      const factory = await createOrganisationsRepository(dbMock)
      const repository = factory()

      await expect(
        repository.insert(buildOrganisation())
      ).rejects.toMatchObject({
        isBoom: true,
        output: {
          statusCode: 409,
          payload: {
            message: expect.stringContaining(
              'accreditations.accreditationNumber'
            )
          }
        },
        event: { action: 'insert_organisation', reference: expect.any(String) }
      })
    })

    it('falls back to "unknown" in the dup-key message from insert when keyPattern is absent', async () => {
      const dbMock = createMockDb({
        insertOne: async () => {
          throw createMongoError('E11000 duplicate key error', { code: 11000 })
        }
      })

      const factory = await createOrganisationsRepository(dbMock)
      const repository = factory()

      await expect(
        repository.insert(buildOrganisation())
      ).rejects.toMatchObject({
        output: {
          statusCode: 409,
          payload: { message: expect.stringContaining('(unknown)') }
        },
        event: {
          action: 'insert_organisation',
          reason: 'fields=unknown type=Error code=11000'
        }
      })
    })

    it('converts E11000 from replace to a curated Boom.conflict without leaking the raw errmsg', async () => {
      const existingOrg = buildOrganisation()
      const existingDoc = {
        ...toStoredOrganisation(existingOrg),
        _id: ObjectId.createFromHexString(existingOrg.id),
        version: 1,
        schemaVersion: 1,
        users: []
      }
      const leakyErrmsg =
        'E11000 duplicate key error collection: epr-backend.epr-organisations index: orgId_1 dup key: { orgId: "conflicting-value" }'
      const dbMock = createMockDb({
        createIndex: async () => {},
        findOne: async () => existingDoc,
        findOneAndUpdate: async () => {
          throw createMongoError(leakyErrmsg, {
            code: 11000,
            keyPattern: { orgId: 1 }
          })
        }
      })

      const factory = await createOrganisationsRepository(dbMock)
      const repository = factory()
      const updatePayload = prepareOrgUpdate(existingOrg, {
        wasteProcessingTypes: ['reprocessor']
      })

      await expect(
        repository.replace(existingOrg.id, 1, updatePayload)
      ).rejects.toMatchObject({
        isBoom: true,
        output: {
          statusCode: 409,
          payload: {
            message: expect.stringContaining('orgId')
          }
        },
        event: {
          action: 'update_organisation',
          reason: 'fields=orgId type=Error code=11000'
        }
      })

      await expect(
        repository.replace(existingOrg.id, 1, updatePayload)
      ).rejects.not.toMatchObject({
        message: expect.stringContaining('conflicting-value')
      })
    })

    it('falls back to "unknown" in the dup-key message from replace when keyPattern is absent', async () => {
      const existingOrg = buildOrganisation()
      const existingDoc = {
        ...toStoredOrganisation(existingOrg),
        _id: ObjectId.createFromHexString(existingOrg.id),
        version: 1,
        schemaVersion: 1,
        users: []
      }
      const dbMock = createMockDb({
        createIndex: async () => {},
        findOne: async () => existingDoc,
        findOneAndUpdate: async () => {
          throw createMongoError('E11000 duplicate key error', { code: 11000 })
        }
      })

      const factory = await createOrganisationsRepository(dbMock)
      const repository = factory()
      const updatePayload = prepareOrgUpdate(existingOrg, {
        wasteProcessingTypes: ['reprocessor']
      })

      await expect(
        repository.replace(existingOrg.id, 1, updatePayload)
      ).rejects.toMatchObject({
        isBoom: true,
        output: {
          statusCode: 409,
          payload: {
            message: expect.stringContaining('unknown')
          }
        }
      })
    })

    it('answers not found from replace when the organisation is deleted after it is read', async () => {
      const existingOrg = buildOrganisation()
      const existingDoc = {
        ...toStoredOrganisation(existingOrg),
        _id: ObjectId.createFromHexString(existingOrg.id),
        version: 1,
        schemaVersion: 1,
        users: []
      }
      const dbMock = createMockDb({
        createIndex: async () => {},
        findOne: async () => existingDoc,
        findOneAndUpdate: async () => null
      })

      const factory = await createOrganisationsRepository(dbMock)
      const repository = factory()

      await expect(
        repository.replace(
          existingOrg.id,
          1,
          prepareOrgUpdate(existingOrg, {
            wasteProcessingTypes: ['reprocessor']
          })
        )
      ).rejects.toMatchObject({
        isBoom: true,
        output: { statusCode: 404 }
      })
    })
  })

  describe('a stored orgId that is not an organisation number', () => {
    it('fails each read, naming the document', async ({
      organisationsRepository,
      mongoClient
    }) => {
      const repository = organisationsRepository()
      const organisation = buildOrganisation({
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Linked Org'
        )
      })
      await repository.insert(organisation)
      await mongoClient
        .db(DATABASE_NAME)
        .collection(COLLECTION_NAME)
        .updateOne(
          { _id: ObjectId.createFromHexString(organisation.id) },
          { $set: { orgId: 0 } }
        )
      const failure = `Stored organisation ${organisation.id} is invalid: "orgId"`

      await expect(repository.findById(organisation.id)).rejects.toThrow(
        failure
      )
      await expect(repository.findAllLinked()).rejects.toThrow(failure)
      await expect(repository.findHighestOrganisationNumber()).rejects.toThrow(
        failure
      )
    })
  })

  describe('findAllLinked query filtering', () => {
    it('excludes documents where linkedDefraOrganisation exists but orgId is null', async ({
      organisationsRepository,
      mongoClient
    }) => {
      const repository = organisationsRepository()
      const collection = mongoClient
        .db(DATABASE_NAME)
        .collection(COLLECTION_NAME)

      const validLinkedOrg = buildOrganisation({
        linkedDefraOrganisation: buildLinkedDefraOrg(
          crypto.randomUUID(),
          'Valid Org'
        )
      })
      await repository.insert(validLinkedOrg)

      const nullOrgIdDoc = buildOrganisation()
      await repository.insert(nullOrgIdDoc)
      await collection.updateOne(
        { _id: ObjectId.createFromHexString(nullOrgIdDoc.id) },
        {
          $set: {
            linkedDefraOrganisation: {
              orgId: null,
              orgName: 'Incomplete Link'
            }
          }
        }
      )

      const result = await repository.findAllLinked()

      expect(result).toHaveLength(1)
      expect(result[0].id).toBe(validLinkedOrg.id)
    })
  })

  describe('status field storage', () => {
    it('does not persist status field to database', async ({
      organisationsRepository,
      mongoClient
    }) => {
      const repository = organisationsRepository()
      const organisation = buildOrganisation()
      await repository.insert(organisation)

      const orgAfterInsert = await repository.findById(organisation.id)
      // Update with status at all levels  (organisation, registration, accreditation)
      await repository.replace(
        organisation.id,
        1,
        prepareOrgUpdate(orgAfterInsert, {
          status: ORGANISATION_STATUS.REJECTED,
          registrations: [
            {
              ...organisation.registrations[0],
              status: REGISTRATION_STATUS.REJECTED
            }
          ],
          accreditations: [
            {
              ...organisation.accreditations[0],
              status: ACCREDITATION_STATUS.REJECTED
            }
          ]
        })
      )

      // Read directly from MongoDB (bypassing repository mapping)
      const rawDoc = /** @type {Record<string, any>} */ (
        await mongoClient
          .db(DATABASE_NAME)
          .collection(COLLECTION_NAME)
          .findOne({ _id: ObjectId.createFromHexString(organisation.id) })
      )

      expect(rawDoc.status).toBeUndefined()
      expect(rawDoc.registrations[0].status).toBeUndefined()
      expect(rawDoc.accreditations[0].status).toBeUndefined()
    })
  })

  describe('registration validTo backward compatibility (PAE-1904)', () => {
    it('does not return validTo on a registration document stored before PAE-1904, without a migration', async ({
      organisationsRepository,
      mongoClient
    }) => {
      const repository = organisationsRepository()
      const organisation = buildOrganisation()
      await repository.insert(organisation)

      // Simulate a document written by an application that predates
      // PAE-1904, i.e. before validTo was removed from the insert/replace
      // schema: write it directly to the collection, bypassing the
      // repository so it never passes through today's schema at all.
      const collection = mongoClient
        .db(DATABASE_NAME)
        .collection(COLLECTION_NAME)
      await collection.updateOne(
        { _id: ObjectId.createFromHexString(organisation.id) },
        { $set: { 'registrations.0.validTo': '2026-12-31' } }
      )

      const rawDoc = /** @type {Record<string, any>} */ (
        await collection.findOne({
          _id: ObjectId.createFromHexString(organisation.id)
        })
      )
      expect(rawDoc.registrations[0].validTo).toBe('2026-12-31')

      const result = await repository.findById(organisation.id)

      expect(result.registrations[0]).not.toHaveProperty('validTo')
    })
  })

  describe('registration number storage', () => {
    it('stores no number field for an unnumbered registration', async ({
      organisationsRepository,
      mongoClient
    }) => {
      const repository = organisationsRepository()
      const organisation = buildOrganisation()
      await repository.insert(organisation)
      const inserted = await repository.findById(organisation.id)
      await repository.replace(
        organisation.id,
        1,
        prepareOrgUpdate(inserted, { wasteProcessingTypes: ['reprocessor'] })
      )

      const rawDoc = /** @type {Record<string, any>} */ (
        await mongoClient
          .db(DATABASE_NAME)
          .collection(COLLECTION_NAME)
          .findOne({ _id: ObjectId.createFromHexString(organisation.id) })
      )

      expect(rawDoc.version).toBe(2)
      for (const registration of rawDoc.registrations) {
        expect(registration).not.toHaveProperty('registrationNumber')
      }
    })
  })

  describe('accreditation number storage', () => {
    it('stores no number field for an unnumbered accreditation', async ({
      organisationsRepository,
      mongoClient
    }) => {
      const repository = organisationsRepository()
      const organisation = buildOrganisation()
      await repository.insert(organisation)
      const inserted = await repository.findById(organisation.id)
      await repository.replace(
        organisation.id,
        1,
        prepareOrgUpdate(inserted, { wasteProcessingTypes: ['reprocessor'] })
      )

      const rawDoc = /** @type {Record<string, any>} */ (
        await mongoClient
          .db(DATABASE_NAME)
          .collection(COLLECTION_NAME)
          .findOne({ _id: ObjectId.createFromHexString(organisation.id) })
      )

      expect(rawDoc.version).toBe(2)
      for (const accreditation of rawDoc.accreditations) {
        expect(accreditation).not.toHaveProperty('accreditationNumber')
      }
    })
  })

  describe('unique number indexes', () => {
    it('starts without rewriting numbers stored before the indexes', async ({
      mongoClient
    }) => {
      const database = mongoClient.db(DATABASE_NAME)
      const collection = database.collection(COLLECTION_NAME)
      const stored = {
        orgId: 1,
        registrations: [
          { id: 'r1' },
          { id: 'r2', registrationNumber: ' reg200001 ' }
        ],
        accreditations: [
          { id: 'a1' },
          { id: 'a2', accreditationNumber: 'acc200001' }
        ]
      }
      await collection.insertOne({ ...stored })

      await createOrganisationsRepository(database)

      const rawDoc = await collection.findOne(
        { orgId: 1 },
        { projection: { _id: 0 } }
      )
      expect(rawDoc).toStrictEqual(stored)
    })

    it('fails to start when two organisations hold one number', async ({
      mongoClient
    }) => {
      const database = mongoClient.db('organisations-holding-a-repeat')
      await database.dropDatabase()
      await database.collection(COLLECTION_NAME).insertMany([
        { orgId: 1, registrations: [{ id: 'r1', registrationNumber: 'REG1' }] },
        { orgId: 2, registrations: [{ id: 'r2', registrationNumber: 'REG1' }] }
      ])

      await expect(
        createOrganisationsRepository(database)
      ).rejects.toMatchObject({
        code: 11000,
        keyPattern: { 'registrations.registrationNumber': 1 }
      })
    })

    it.for([
      ['registrations', 'registrationNumber'],
      ['accreditations', 'accreditationNumber']
    ])(
      'refuses a number in %s that another organisation holds, at the database',
      async ([items, field], { organisationsRepository, mongoClient }) => {
        organisationsRepository()
        const collection = mongoClient
          .db(DATABASE_NAME)
          .collection(COLLECTION_NAME)
        await collection.insertOne({
          orgId: 1,
          [items]: [{ id: 'x1' }, { id: 'x2', [field]: 'NUMBER1' }]
        })
        await collection.insertOne({
          orgId: 2,
          [items]: [{ id: 'y1' }, { id: 'y2', [field]: 'NUMBER2' }]
        })

        await expect(
          collection.insertOne({
            orgId: 3,
            [items]: [{ id: 'z1', [field]: 'NUMBER1' }]
          })
        ).rejects.toMatchObject({ code: 11000 })
      }
    )
  })
})
