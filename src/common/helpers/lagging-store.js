import { readAtMinimumVersion } from './polling/read-at-minimum-version.js'

/**
 * @template T
 * @typedef {{
 *   primary: T,
 *   secondary: () => T,
 *   write: <R>(change: (primary: T) => R) => R
 * }} LaggingStore
 */

/**
 * Resolves once every lagging store has caught up with the writes made so
 * far. A test's own set-up waits for it, and so does an in-memory adapter
 * before each read at a minimum version. Code under test never does: it waits
 * for the version it needs, as it must against MongoDB.
 *
 * @returns {Promise<void>}
 */
export const settled = () => new Promise((resolve) => setImmediate(resolve))

/**
 * Stands for time passing between two requests in a test, where the first
 * writes and the later one reads with no version to wait for. The test
 * assumes that time has passed between the two requests. Without that, the
 * read could miss the write, so the test could in principle fail. Code under
 * test never relies on this.
 *
 * @returns {Promise<void>}
 */
export const timePassesBetweenRequests = () => settled()

/**
 * A secondary catches up on the next tick, so a version that has not arrived
 * within this budget never will.
 */
const CATCH_UP_BUDGET = { budgetMs: 25, firstWaitMs: 1 }

/**
 * Reads from a lagging store's secondary at `minimumVersion` or later, as
 * `readAtMinimumVersion` does. Each read at a minimum version first lets the
 * store catch up, so a retry never runs ahead of the catch-up, however long
 * the event loop is blocked. A read with no minimum version reads once, and
 * still lags.
 *
 * @template {{ version: number }} T
 * @overload
 * @param {() => T | null} read
 * @param {number} minimumVersion
 * @returns {Promise<T>}
 */
/**
 * @template {{ version: number }} T
 * @overload
 * @param {() => T | null} read
 * @param {number} [minimumVersion]
 * @returns {Promise<T | null>}
 */
/**
 * @template {{ version: number }} T
 * @param {() => T | null} read
 * @param {number} [minimumVersion]
 * @returns {Promise<T | null>}
 */
export async function readSecondaryAtMinimumVersion(read, minimumVersion) {
  return minimumVersion === undefined
    ? read()
    : readAtMinimumVersion(
        async () => {
          await settled()
          return read()
        },
        minimumVersion,
        CATCH_UP_BUDGET
      )
}

/**
 * An in-memory store whose reads lag its writes, as reads from a MongoDB
 * secondary do. Every write goes to the primary, and the secondary catches up
 * with all of them on the next tick, inserts and deletes included.
 *
 * An in-memory adapter checks a write against `primary`, makes it through
 * `write`, and serves every read from `secondary()`. Code that reads its own
 * write must wait for it, as it must against MongoDB.
 *
 * @template T
 * @param {T} primary - the store's contents, such as a Map or an array, which
 *   the store keeps and changes in place
 * @returns {LaggingStore<T>}
 */
export const createLaggingStore = (primary) => {
  let secondary = structuredClone(primary)
  /** @type {NodeJS.Immediate | null} */
  let catchingUp = null

  const catchUp = () => {
    secondary = structuredClone(primary)
    catchingUp = null
  }

  return {
    primary,
    secondary: () => secondary,
    write: (change) => {
      const result = change(primary)
      catchingUp ??= setImmediate(catchUp)
      return result
    }
  }
}
