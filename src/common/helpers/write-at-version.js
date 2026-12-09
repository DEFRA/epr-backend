/**
 * @import {
 *   Collection,
 *   Document,
 *   Filter,
 *   FindOneAndUpdateOptions,
 *   WithId
 * } from 'mongodb'
 */
import { randomUUID } from 'node:crypto'

import { ReturnDocument } from 'mongodb'

/**
 * The field each successful versioned write stamps with its own id, so the
 * write can tell from the document it gets back whether it was the one that
 * changed it. The helper owns it as it owns `version`, and a mapper from a
 * stored document leaves it out.
 */
export const WRITE_ID = 'lastWriteId'

/**
 * The stamp a stored document carries once a versioned write has changed it.
 *
 * @typedef {{ lastWriteId?: string }} WriteStamp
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
 * @property {Filter<any>} filter - picks out the one document to write, whatever type its id has
 * @property {number} version - the version the caller read, which the stored
 *   document must still be at
 * @property {FindOneAndUpdateOptions} [options] - `arrayFilters` for the
 *   update's `$[name]` paths, and a `projection` of the document it returns
 * @property {(currentVersion: number) => Error} [conflict] - the error to
 *   throw when the stored document is at another version. Without it, that
 *   write resolves null, as a missing document does
 */

/**
 * The changes a versioned write can make: `$set` and `$unset` fields, and
 * `$push` one value onto an array. A path may name array elements as
 * `$[name]`, which `options.arrayFilters` picks out by equality. The helper
 * owns `version`, and sets the next one whatever the update says.
 *
 * @typedef {{
 *   $set?: Record<string, unknown>,
 *   $unset?: Record<string, unknown>,
 *   $push?: Record<string, unknown>
 * }} VersionedUpdate
 */

/**
 * @typedef {{ update: VersionedUpdate, replacement?: never }
 *   | { replacement: Document, update?: never }} VersionedChange
 */

/**
 * @typedef {{ guard?: never, refused?: never }
 *   | {
 *       guard: Document,
 *       refused: (current: WithId<Document>) => Error,
 *       conflict: (currentVersion: number) => Error
 *     }} VersionedGuard
 */

/**
 * @typedef {VersionedWriteTarget & VersionedChange & VersionedGuard} VersionedWrite
 */

const ELEMENT_SEGMENT = /^\$\[(\w+)\]$/

/**
 * @param {string} message
 * @returns {never}
 */
const cannotExpress = (message) => {
  throw new Error(`writeAtVersion cannot express ${message}`)
}

/** @param {unknown} value */
const isOperatorExpression = (value) =>
  typeof value === 'object' &&
  value !== null &&
  Object.keys(value).some((key) => key.startsWith('$'))

/**
 * Reads a path within a value, as an expression.
 *
 * @param {unknown} value
 * @param {string[]} path
 */
const fieldAt = (value, path) =>
  path.reduce(
    (input, field) => ({ $getField: { field, input } }),
    /** @type {unknown} */ (value)
  )

/**
 * What each `$[name]` must match, as an expression on its element.
 *
 * @param {Document[]} arrayFilters
 * @returns {Map<string, (element: string) => Document>}
 */
const elementMatchers = (arrayFilters) => {
  /** @type {Map<string, Array<[string[], unknown]>>} */
  const conditions = new Map()
  for (const [path, value] of arrayFilters.flatMap(Object.entries)) {
    if (isOperatorExpression(value)) {
      cannotExpress(`the array filter on ${path}, which is not an equality`)
    }
    const [name, ...within] = path.split('.')
    conditions.set(name, [...(conditions.get(name) ?? []), [within, value]])
  }
  return new Map(
    [...conditions].map(([name, equalities]) => [
      name,
      (element) => ({
        $and: equalities.map(([within, value]) => ({
          $eq: [fieldAt(element, within), { $literal: value }]
        }))
      })
    ])
  )
}

/**
 * Changes the value at `path` within `base`, as an expression. Each level binds
 * its value once, so the expression grows with the path, not exponentially.
 *
 * @param {unknown} base
 * @param {string[]} path
 * @param {(current: unknown) => unknown} change
 * @param {Map<string, (element: string) => Document>} matchers
 * @param {number} [depth]
 * @returns {unknown}
 */
const changeAt = (base, path, change, matchers, depth = 0) => {
  if (path.length === 0) {
    return change(base)
  }
  const [segment, ...rest] = path
  const value = `value${depth}`
  const element = `element${depth}`
  const matches = matchers.get(ELEMENT_SEGMENT.exec(segment)?.[1] ?? '')

  if (segment.startsWith('$') && !matches) {
    cannotExpress(`the path segment ${segment}`)
  }

  const changed = matches
    ? {
        $cond: [
          { $isArray: `$$${value}` },
          {
            $map: {
              input: `$$${value}`,
              as: element,
              in: {
                $cond: [
                  matches(`$$${element}`),
                  changeAt(`$$${element}`, rest, change, matchers, depth + 1),
                  `$$${element}`
                ]
              }
            }
          },
          `$$${value}`
        ]
      }
    : {
        $mergeObjects: [
          `$$${value}`,
          {
            [segment]: changeAt(
              fieldAt(`$$${value}`, [segment]),
              rest,
              change,
              matchers,
              depth + 1
            )
          }
        ]
      }

  return { $let: { vars: { [value]: base }, in: changed } }
}

/**
 * How an update operator changes the value at its path: the path it changes
 * and the expression for the changed value.
 *
 * @typedef {(path: string[], value: unknown) => [string[], (current: unknown) => unknown]} OperatorChange
 */

/** @type {OperatorChange} */
const setValue = (path, value) => [path, () => ({ $literal: value })]

/** @type {OperatorChange} */
const appendValue = (path, value) => [
  path,
  (current) => ({
    $concatArrays: [{ $ifNull: [current, []] }, [{ $literal: value }]]
  })
]

/** @type {OperatorChange} */
const removeField = (path) => [
  path.slice(0, -1),
  (parent) => ({ $unsetField: { field: path.at(-1), input: parent } })
]

/** @type {Record<string, OperatorChange>} */
const OPERATORS = {
  $set: setValue,
  $push: appendValue,
  $unset: removeField
}

/**
 * The document as the update leaves it, as an expression on the stored one.
 *
 * @param {VersionedUpdate} update
 * @param {Document[]} arrayFilters
 */
const updated = (update, arrayFilters) => {
  const matchers = elementMatchers(arrayFilters)
  return Object.entries(update).reduce((document, [operator, fields]) => {
    const operation =
      OPERATORS[operator] ?? cannotExpress(`the operator ${operator}`)
    return Object.entries(fields).reduce((inner, [path, value]) => {
      const [at, change] = operation(path.split('.'), value)
      return changeAt(inner, at, change, matchers)
    }, document)
  }, /** @type {unknown} */ ('$$ROOT'))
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
 * It is one write and no read. The write matches the document by the filter
 * alone, changes it only when the version and the guard hold, and stamps the
 * change with an id of its own. The document it gets back then answers every
 * case: none means no document matches the filter, and it resolves null. The
 * stamp means the write changed it. Otherwise, at another version it throws
 * the caller's conflict, and at the version it was refused by the guard. A
 * caller that gives no conflict gets null for a document at another version.
 *
 * @param {Collection<any>} collection
 * @param {VersionedWrite} write
 * @returns {Promise<WithId<Document> | null>}
 */
export const writeAtVersion = async (collection, write) => {
  const { filter, version, guard, options = {} } = write
  const { arrayFilters = [], projection, ...writeOptions } = options
  const writeId = randomUUID()
  const stamp = { version: version + 1, [WRITE_ID]: writeId }

  const written = write.update
    ? { $mergeObjects: [updated(write.update, arrayFilters), stamp] }
    : {
        $mergeObjects: [{ _id: '$_id' }, { $literal: write.replacement }, stamp]
      }
  const holds = guard
    ? { $and: [storedVersionIs(version), guard] }
    : storedVersionIs(version)

  const after = await collection.findOneAndUpdate(
    filter,
    [{ $replaceWith: { $cond: [holds, written, '$$ROOT'] } }],
    {
      ...writeOptions,
      ...(projection && {
        projection: { ...projection, version: 1, [WRITE_ID]: 1 }
      }),
      returnDocument: ReturnDocument.AFTER
    }
  )

  if (!after) {
    return null
  }
  const { [WRITE_ID]: stampedBy, ...document } = after
  if (stampedBy === writeId) {
    return document
  }

  const currentVersion = after.version ?? 1
  if (write.refused && currentVersion === version) {
    throw write.refused(document)
  }
  if (!write.conflict) {
    return null
  }
  throw write.conflict(currentVersion)
}
