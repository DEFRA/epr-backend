import Boom from '@hapi/boom'

import { readAtMinimumVersion } from './read-at-minimum-version.js'

const NOT_FOUND = 404

/**
 * The callers are tests and dev endpoints, which read their own writes
 * straight away, so the first read again comes soon.
 */
const SOON_AFTER_THE_WRITE = { firstWaitMs: 1 }

/**
 * Treats a 404 as a record not found yet, since a read from a secondary that
 * has not caught up with an insert finds nothing.
 *
 * @param {unknown} error
 * @returns {null}
 */
const notFoundYet = (error) => {
  if (Boom.isBoom(error, NOT_FOUND)) {
    return null
  }
  throw error
}

/**
 * Reads a resource until its version is at least `expectedVersion`, as
 * `readAtMinimumVersion` does, and throws if it never gets there.
 *
 * Returns the resource read. The shape varies by repository (organisations,
 * summary-logs, ...), so the return is intentionally untyped.
 *
 * @template {string} Id
 * @param {{findById: (arg0: Id) => Promise<{ version: number } | null>}} repository - Repository instance with findById method
 * @param {Id} id - Resource ID to poll
 * @param {number} expectedVersion - Version number to wait for
 * @returns {Promise<any>}
 * @throws {Error} If the resource never appears, or a 500 consistency timeout
 *   if it never reaches the version
 */
export const waitForVersion = async (repository, id, expectedVersion) => {
  const found = await readAtMinimumVersion(
    () => repository.findById(id).catch(notFoundYet),
    expectedVersion,
    SOON_AFTER_THE_WRITE
  )
  if (!found) {
    throw new Error(`Timeout waiting for version ${expectedVersion} on ${id}`)
  }
  return found
}
