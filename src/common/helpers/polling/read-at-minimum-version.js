import { errorCodes } from '#common/enums/error-codes.js'
import { internal } from '#common/helpers/logging/cdp-boom.js'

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
 * Names the version asked for and the last version read, so a logged timeout
 * shows whether the record was missing or behind.
 *
 * @param {number} minimumVersion
 * @param {{ version: number } | null} lastRead
 */
const consistencyTimeout = (minimumVersion, lastRead) =>
  internal(
    'Consistency timeout waiting for minimum version',
    errorCodes.consistencyTimeout,
    {
      event: {
        action: 'read_at_minimum_version',
        reason: `minimum_version=${minimumVersion} last_seen_version=${lastRead?.version ?? 'none'}`
      }
    }
  )

/**
 * Reads a record until its version is at least `minimumVersion`, waiting
 * longer between each read, for up to the budget. Without a minimum version
 * it reads once, and resolves null for a missing record.
 *
 * A minimum version comes from a write the caller made, so the record exists.
 * When it is still missing or below the minimum version at the end of the
 * budget, the secondary is behind, and the read throws a 500 consistency
 * timeout. A later request will likely succeed, once the secondary catches up.
 *
 * @template {{ version: number }} T
 * @overload
 * @param {() => Promise<T | null>} read
 * @param {number} minimumVersion
 * @param {ConsistencyBudget} [budget]
 * @returns {Promise<T>}
 */
/**
 * @template {{ version: number }} T
 * @overload
 * @param {() => Promise<T | null>} read
 * @param {number | undefined} minimumVersion
 * @param {ConsistencyBudget} [budget]
 * @returns {Promise<T | null>}
 */
/**
 * @template {{ version: number }} T
 * @param {() => Promise<T | null>} read
 * @param {number | undefined} minimumVersion
 * @param {ConsistencyBudget} [budget]
 * @returns {Promise<T | null>}
 */
export async function readAtMinimumVersion(
  read,
  minimumVersion,
  {
    budgetMs = DEFAULT_CONSISTENCY_BUDGET_MS,
    firstWaitMs = DEFAULT_FIRST_WAIT_MS
  } = {}
) {
  if (minimumVersion === undefined) {
    return read()
  }

  const deadline = performance.now() + budgetMs
  let waitMs = firstWaitMs

  while (true) {
    const found = await read()
    if (found && found.version >= minimumVersion) {
      return found
    }

    const remainingMs = deadline - performance.now()
    if (remainingMs <= 0) {
      throw consistencyTimeout(minimumVersion, found)
    }

    await wait(Math.min(waitMs, remainingMs)) // NOSONAR: javascript:S9382 - each read must wait for the one before it
    waitMs = Math.min(waitMs * 2, LONGEST_WAIT_MS)
  }
}
