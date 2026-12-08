import Boom from '@hapi/boom'

/**
 * How long a read waits for a write to reach the secondary it reads from.
 * Measured secondary lag in production averages well under a second and has
 * reached 3 to 4 seconds.
 */
export const DEFAULT_CONSISTENCY_BUDGET_MS = 5000

const DEFAULT_FIRST_WAIT_MS = 25
const LONGEST_WAIT_MS = 1000

/**
 * @typedef {{ budgetMs?: number, firstWaitMs?: number }} ConsistencyBudget
 */

/** @param {number} ms */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Reads a record until its version is at least `minimumVersion`, waiting
 * longer between each read, for up to the budget. Without a minimum version
 * it reads once.
 *
 * Resolves null when the record never appears, and throws a 500 consistency
 * timeout when it appears but stays below the minimum version.
 *
 * @template {{ version: number }} T
 * @param {() => Promise<T | null>} read
 * @param {number | undefined} minimumVersion
 * @param {ConsistencyBudget} [budget]
 * @returns {Promise<T | null>}
 */
export const readAtMinimumVersion = async (
  read,
  minimumVersion,
  {
    budgetMs = DEFAULT_CONSISTENCY_BUDGET_MS,
    firstWaitMs = DEFAULT_FIRST_WAIT_MS
  } = {}
) => {
  if (minimumVersion === undefined) {
    return read()
  }

  const deadline = Date.now() + budgetMs
  let waitMs = firstWaitMs

  while (true) {
    const found = await read()
    if (found && found.version >= minimumVersion) {
      return found
    }

    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) {
      if (!found) {
        return null
      }
      throw Boom.internal('Consistency timeout waiting for minimum version')
    }

    await wait(Math.min(waitMs, remainingMs)) // NOSONAR: javascript:S9382 - each read must wait for the one before it
    waitMs = Math.min(waitMs * 2, LONGEST_WAIT_MS)
  }
}
