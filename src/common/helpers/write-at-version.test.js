import Boom from '@hapi/boom'
import { MongoClient } from 'mongodb'
import { describe, expect } from 'vitest'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { writeAtVersion } from './write-at-version.js'

/** @import { Collection, Document } from 'mongodb' */
/** @import { VersionedWrite } from './write-at-version.js' */
/** @import { TestAPI } from 'vitest' */
/** @typedef {Document & { _id: string }} TestDocument */

const DATABASE_NAME = 'epr-backend'
const COLLECTION_NAME = 'write-at-version'

const it = /** @type {TestAPI<{ collection: Collection<TestDocument> }>} */ (
  mongoIt.extend({
    collection: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      const collection = /** @type {Collection<TestDocument>} */ (
        client.db(DATABASE_NAME).collection(COLLECTION_NAME)
      )
      await collection.deleteMany({})
      await use(collection)
      await client.close()
    }
  })
)

/** @param {number} currentVersion */
const conflict = (currentVersion) =>
  Boom.conflict(`stale, current version is ${currentVersion}`)

const refused = () => Boom.internal('refused by the guard')

describe('writeAtVersion', () => {
  it('applies an update at the version and returns the document at the next version', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 3, name: 'old' })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 3,
      update: { $set: { name: 'new' } },
      conflict
    })

    expect(written).toEqual({ _id: 'a', version: 4, name: 'new' })
    expect(await collection.findOne({ _id: 'a' })).toEqual(written)
  })

  it('replaces the document at the version and returns it at the next version', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 3, name: 'old', gone: 1 })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 3,
      replacement: { name: 'new' },
      conflict
    })

    expect(written).toEqual({ _id: 'a', version: 4, name: 'new' })
    expect(await collection.findOne({ _id: 'a' })).toEqual(written)
  })

  it('sets the next version whatever version the replacement carries', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 3 })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 3,
      replacement: { version: 1 },
      conflict
    })

    expect(written?.version).toBe(4)
  })

  it('reads a document stored without a version as version 1', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', name: 'old' })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 1,
      update: { $set: { name: 'new' } },
      conflict
    })

    expect(written).toEqual({ _id: 'a', version: 2, name: 'new' })
  })

  it('passes the write options on, such as array filters and a projection', async ({
    collection
  }) => {
    await collection.insertOne({
      _id: 'a',
      version: 1,
      items: [
        { id: 'x', value: 1 },
        { id: 'y', value: 1 }
      ]
    })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 1,
      update: { $set: { 'items.$[item].value': 2 } },
      options: {
        arrayFilters: [{ 'item.id': 'y' }],
        projection: { version: 1 }
      },
      conflict
    })

    expect(written).toEqual({ _id: 'a', version: 2 })
    expect(await collection.findOne({ _id: 'a' })).toMatchObject({
      items: [
        { id: 'x', value: 1 },
        { id: 'y', value: 2 }
      ]
    })
  })

  it('throws the conflict, naming the current version, and leaves a document at another version', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 4, name: 'old' })

    await expect(
      writeAtVersion(collection, {
        filter: { _id: 'a' },
        version: 3,
        update: { $set: { name: 'new' } },
        conflict
      })
    ).rejects.toThrow('stale, current version is 4')

    expect(await collection.findOne({ _id: 'a' })).toEqual({
      _id: 'a',
      version: 4,
      name: 'old'
    })
  })

  it('names version 1 in the conflict for a document stored without a version', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a' })

    await expect(
      writeAtVersion(collection, {
        filter: { _id: 'a' },
        version: 2,
        update: { $set: { name: 'new' } },
        conflict
      })
    ).rejects.toThrow('stale, current version is 1')
  })

  it('resolves null when no document matches the filter', async ({
    collection
  }) => {
    const written = await writeAtVersion(collection, {
      filter: { _id: 'missing' },
      version: 1,
      update: { $set: { name: 'new' } },
      conflict
    })

    expect(written).toBeNull()
    expect(await collection.countDocuments()).toBe(0)
  })

  it('resolves null without a conflict to throw, whatever the version', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 4, name: 'old' })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 3,
      update: { $set: { name: 'new' } }
    })

    expect(written).toBeNull()
    expect(await collection.findOne({ _id: 'a' })).toEqual({
      _id: 'a',
      version: 4,
      name: 'old'
    })
  })

  it('writes nothing when the condition the caller put in its filter fails', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 1, low: 2, high: 1 })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a', $expr: { $lt: ['$low', '$high'] } },
      version: 1,
      update: { $set: { name: 'new' } },
      conflict
    })

    expect(written).toBeNull()
    expect(await collection.findOne({ _id: 'a' })).toEqual({
      _id: 'a',
      version: 1,
      low: 2,
      high: 1
    })
  })

  it('reads from the primary to explain a missed write', async () => {
    const findOne = vi.fn(async () => ({ _id: 'a', version: 4 }))
    const missing = /** @type {Collection<TestDocument>} */ (
      /** @type {unknown} */ ({
        findOneAndUpdate: async () => null,
        findOne
      })
    )

    await expect(
      writeAtVersion(missing, {
        filter: { _id: 'a' },
        version: 3,
        update: { $set: { name: 'new' } },
        conflict
      })
    ).rejects.toThrow('stale, current version is 4')

    expect(findOne).toHaveBeenCalledWith(
      { _id: 'a' },
      expect.objectContaining({ readPreference: 'primary' })
    )
  })

  it('throws the conflict when its read lags and shows the version the write missed', async () => {
    const lagging = /** @type {Collection<TestDocument>} */ (
      /** @type {unknown} */ ({
        findOneAndUpdate: async () => null,
        findOne: async () => ({ _id: 'a', version: 3 })
      })
    )

    await expect(
      writeAtVersion(lagging, {
        filter: { _id: 'a' },
        version: 3,
        update: { $set: { name: 'new' } },
        conflict
      })
    ).rejects.toThrow('stale, current version is 3')
  })

  describe('with a guard', () => {
    it('needs a conflict, without which a refusal could never be reached', () => {
      /** @type {VersionedWrite} */
      // @ts-expect-error a guard without a conflict is not a versioned write
      const write = {
        filter: { _id: 'a' },
        version: 1,
        update: { $set: { watermark: 5 } },
        guard: { $gte: [5, '$watermark'] },
        refused
      }

      expect(write.guard).toBeDefined()
    })

    const guard = { $gte: [5, { $ifNull: ['$watermark', 0] }] }

    it('writes when the guard holds', async ({ collection }) => {
      await collection.insertOne({ _id: 'a', version: 1, watermark: 4 })

      const written = await writeAtVersion(collection, {
        filter: { _id: 'a' },
        version: 1,
        update: { $set: { watermark: 5 } },
        guard,
        conflict,
        refused
      })

      expect(written).toEqual({ _id: 'a', version: 2, watermark: 5 })
    })

    it('throws the refusal, given the current document, when the guard fails at the version', async ({
      collection
    }) => {
      await collection.insertOne({ _id: 'a', version: 1, watermark: 6 })
      const refusedWith = vi.fn(refused)

      await expect(
        writeAtVersion(collection, {
          filter: { _id: 'a' },
          version: 1,
          update: { $set: { watermark: 5 } },
          guard,
          readOptions: { projection: { version: 1, watermark: 1 } },
          conflict,
          refused: refusedWith
        })
      ).rejects.toThrow('refused by the guard')

      expect(refusedWith).toHaveBeenCalledWith({
        _id: 'a',
        version: 1,
        watermark: 6
      })
      expect(await collection.findOne({ _id: 'a' })).toEqual({
        _id: 'a',
        version: 1,
        watermark: 6
      })
    })

    it('reads the version to explain a missed write, whatever projection the caller gives', async ({
      collection
    }) => {
      await collection.insertOne({ _id: 'a', version: 2, watermark: 6 })

      await expect(
        writeAtVersion(collection, {
          filter: { _id: 'a' },
          version: 1,
          update: { $set: { watermark: 5 } },
          guard,
          readOptions: { projection: { watermark: 1 } },
          conflict,
          refused
        })
      ).rejects.toThrow('stale, current version is 2')
    })

    it('throws the conflict when the document is at another version, whatever the guard', async ({
      collection
    }) => {
      await collection.insertOne({ _id: 'a', version: 2, watermark: 6 })

      await expect(
        writeAtVersion(collection, {
          filter: { _id: 'a' },
          version: 1,
          update: { $set: { watermark: 5 } },
          guard,
          conflict,
          refused
        })
      ).rejects.toThrow('stale, current version is 2')
    })
  })
})
