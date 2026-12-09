/**
 * @import {
 *   Collection,
 *   Document,
 *   Filter,
 *   FindOneAndUpdateOptions,
 *   FindOptions,
 *   UpdateFilter,
 *   WithId
 * } from 'mongodb'
 */

/**
 * A document stored before it carried a version is at version 1.
 *
 * @param {number} version
 */
const storedVersionIs = (version) => ({
  $eq: [{ $ifNull: ['$version', 1] }, version]
})

/**
 * @typedef {object} VersionedWriteTarget
 * @property {Filter<any>} filter - picks out the one document to write, whatever type its `_id` has
 * @property {number} version - the version the caller read, which the stored
 *   document must still be at
 * @property {FindOneAndUpdateOptions} [options] - passed on to the write, such
 *   as `arrayFilters` or a `projection` of the document it returns
 * @property {FindOptions} [readOptions] - how the read that explains a write
 *   that matched nothing reads, such as its `projection`
 * @property {(currentVersion: number) => Error} [conflict] - the error to
 *   throw when the stored document is at another version. Without it, a write
 *   that matches nothing resolves null whatever the reason, and reads nothing
 */

/**
 * @typedef {{ update: UpdateFilter<Document>, replacement?: never }
 *   | { replacement: Document, update?: never }} VersionedChange
 */

/**
 * @typedef {{ guard?: never, refused?: never }
 *   | { guard: Document, refused: (current: WithId<Document>) => Error }} VersionedGuard
 */

/**
 * @typedef {VersionedWriteTarget & VersionedChange & VersionedGuard} VersionedWrite
 */

/**
 * Explains a versioned write that matched nothing: the document is missing,
 * at another version, or refused by the guard.
 *
 * @param {Collection<Document>} collection
 * @param {VersionedWrite} write
 * @returns {Promise<null>}
 */
const explainMiss = async (
  collection,
  { filter, version, readOptions, conflict, refused }
) => {
  const current = await collection.findOne(filter, {
    projection: { version: 1 },
    ...readOptions
  })

  if (!current) {
    return null
  }

  const currentVersion = current.version ?? 1
  if (currentVersion !== version) {
    throw /** @type {NonNullable<typeof conflict>} */ (conflict)(currentVersion)
  }

  throw /** @type {NonNullable<typeof refused>} */ (refused)(current)
}

/**
 * Writes one document only while it is still at the version the caller read,
 * and moves it to the next version. This is the compare-and-set every
 * versioned write makes. It returns the document as written, so the caller
 * has the new version to pass to a read at a minimum version.
 *
 * Give `update` to change some fields, or `replacement` to replace the whole
 * document. A `guard` is another condition the document must meet, as an
 * aggregation expression, and `refused` gives the error for a document at the
 * version that fails it.
 *
 * When no document matches the filter, it resolves null. When the document
 * is at another version, it throws the caller's conflict and leaves the
 * document as it is. A caller that gives no conflict gets null for either.
 *
 * @param {Collection<any>} collection
 * @param {VersionedWrite} write
 * @returns {Promise<WithId<Document> | null>}
 */
export const writeAtVersion = async (collection, write) => {
  const { filter, version, guard, options = {} } = write
  const next = { version: version + 1 }
  const atVersion = {
    ...filter,
    $expr: guard
      ? { $and: [storedVersionIs(version), guard] }
      : storedVersionIs(version)
  }
  const writeOptions = /** @type {const} */ ({
    ...options,
    returnDocument: 'after'
  })

  const written = await (write.update
    ? collection.findOneAndUpdate(
        atVersion,
        { ...write.update, $set: { ...write.update.$set, ...next } },
        writeOptions
      )
    : collection.findOneAndReplace(
        atVersion,
        { ...write.replacement, ...next },
        writeOptions
      ))

  if (written) {
    return written
  }
  return write.conflict ? explainMiss(collection, write) : null
}
