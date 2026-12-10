import Boom from '@hapi/boom'
import { MongoClient } from 'mongodb'
import { describe, expect } from 'vitest'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { WRITE_ID, writeAtVersion } from './write-at-version.js'

/** @import { Collection, Document, FindOneAndUpdateOptions } from 'mongodb' */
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

/**
 * The stored document, without the stamp the helper owns.
 *
 * @param {Collection<TestDocument>} collection
 * @param {string} id
 */
const stored = async (collection, id) => {
  /** @type {Document | null} */
  const document = await collection.findOne({ _id: id })
  const { [WRITE_ID]: _stamp, ...rest } = document ?? {}
  return rest
}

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
    expect(await stored(collection, 'a')).toEqual(written)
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
    expect(await stored(collection, 'a')).toEqual(written)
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

  it('sets the next version whatever version the update sets', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 3 })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 3,
      update: { $set: { version: 1 } },
      conflict
    })

    expect(written?.version).toBe(4)
  })

  it('writes values as they are, even ones that look like expressions', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 1 })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 1,
      update: { $set: { name: '$version', rule: { $add: [1, 1] } } },
      conflict
    })

    expect(written).toEqual({
      _id: 'a',
      version: 2,
      name: '$version',
      rule: { $add: [1, 1] }
    })
    expect(await stored(collection, 'a')).toEqual(written)
  })

  it('sets a nested field, making the objects on its path', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 1, status: { at: 1 } })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 1,
      update: {
        $set: { 'status.current': 'issued', 'audit.issued.by': 'someone' }
      },
      conflict
    })

    expect(written).toEqual({
      _id: 'a',
      version: 2,
      status: { at: 1, current: 'issued' },
      audit: { issued: { by: 'someone' } }
    })
    expect(await stored(collection, 'a')).toEqual(written)
  })

  it('appends to an array, making it when the document has none', async ({
    collection
  }) => {
    await collection.insertOne({
      _id: 'a',
      version: 1,
      status: { history: [{ to: 'draft' }] }
    })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 1,
      update: {
        $push: { 'status.history': { to: 'issued' }, notes: 'first' }
      },
      conflict
    })

    expect(written).toEqual({
      _id: 'a',
      version: 2,
      status: { history: [{ to: 'draft' }, { to: 'issued' }] },
      notes: ['first']
    })
  })

  it('removes a field', async ({ collection }) => {
    await collection.insertOne({ _id: 'a', version: 1, link: 'x', name: 'n' })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 1,
      update: { $unset: { link: '' } },
      conflict
    })

    expect(written).toEqual({ _id: 'a', version: 2, name: 'n' })
  })

  it('changes the array elements its array filters pick out, and returns the projection asked for', async ({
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
    expect(await stored(collection, 'a')).toEqual({
      _id: 'a',
      version: 2,
      items: [
        { id: 'x', value: 1 },
        { id: 'y', value: 2 }
      ]
    })
  })

  it('leaves a missing array missing when an array filter names it', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 1 })

    const written = await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 1,
      update: { $set: { 'items.$[item].value': 2 } },
      options: { arrayFilters: [{ 'item.id': 'y' }] },
      conflict
    })

    expect(written).toEqual({ _id: 'a', version: 2 })
  })

  /** @type {Array<[string, Document, FindOneAndUpdateOptions]>} */
  const inexpressible = [
    ['an operator it does not know', { $inc: { count: 1 } }, {}],
    ['a positional path', { $set: { 'items.$.value': 2 } }, {}],
    [
      'an array filter that is not an equality',
      { $set: { 'items.$[item].value': 2 } },
      { arrayFilters: [{ 'item.id': { $in: ['y'] } }] }
    ]
  ]

  it.for(inexpressible)(
    'refuses %s, and writes nothing',
    async ([, update, options], { collection }) => {
      await collection.insertOne({ _id: 'a', version: 1 })

      await expect(
        writeAtVersion(collection, {
          filter: { _id: 'a' },
          version: 1,
          update,
          options,
          conflict
        })
      ).rejects.toThrow('writeAtVersion cannot express')

      expect(await collection.findOne({ _id: 'a' })).toEqual({
        _id: 'a',
        version: 1
      })
    }
  )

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

  it('throws the conflict for a write that lost the race to the next version', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 3, name: 'old' })
    await writeAtVersion(collection, {
      filter: { _id: 'a' },
      version: 3,
      update: { $set: { name: 'first' } },
      conflict
    })

    await expect(
      writeAtVersion(collection, {
        filter: { _id: 'a' },
        version: 3,
        update: { $set: { name: 'second' } },
        conflict
      })
    ).rejects.toThrow('stale, current version is 4')

    expect(await stored(collection, 'a')).toEqual({
      _id: 'a',
      version: 4,
      name: 'first'
    })
  })

  it('names the current version in the conflict, whatever projection the caller gives', async ({
    collection
  }) => {
    await collection.insertOne({ _id: 'a', version: 4, name: 'old' })

    await expect(
      writeAtVersion(collection, {
        filter: { _id: 'a' },
        version: 3,
        update: { $set: { name: 'new' } },
        options: { projection: { name: 1 } },
        conflict
      })
    ).rejects.toThrow('stale, current version is 4')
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
