import { readAtMinimumVersion } from './polling/read-at-minimum-version.js'

/**
 * @template T
 * @typedef {{
 *   primary: T,
 *   secondary: () => T,
 *   write: <R>(change: (primary: T) => R) => R,
 *   catchUp: () => void
 * }} LaggingStore
 */

/** @type {Set<() => void>} */
const storesBehind = new Set()

/**
 * Catches every lagging store up with the writes made so far. A unit or
 * contract test waits for it to arrange set-up that had already settled
 * before the behaviour under test, or to check what a write stored where the
 * write does not return what the test needs. Production code never calls it:
 * it waits for the version it needs, as it must against MongoDB.
 *
 * @returns {Promise<void>}
 */
export const settled = async () => {
  for (const catchUp of storesBehind) {
    catchUp()
  }
}

/**
 * Stands for time passing between two requests, which a test through the
 * server needs before a later request, or the test itself, can see what an
 * earlier request wrote. Production code never calls it.
 *
 * @returns {Promise<void>}
 */
export const timePassesBetweenRequests = () => settled()

/** A store caught up before the read holds every version written so far. */
const CATCH_UP_BUDGET = { budgetMs: 25, firstWaitMs: 1 }

/**
 * Reads from a lagging store's secondary at `minimumVersion` or later, as
 * `readAtMinimumVersion` does. A read at a minimum version first catches the
 * store up, as a secondary eventually reaches the version a reader waits for.
 * A read with no minimum version reads once, and still lags.
 *
 * @template {{ version: number }} T
 * @overload
 * @param {LaggingStore<unknown>} store
 * @param {() => T | null} read
 * @param {number} minimumVersion
 * @returns {Promise<T>}
 */
/**
 * @template {{ version: number }} T
 * @overload
 * @param {LaggingStore<unknown>} store
 * @param {() => T | null} read
 * @param {number} [minimumVersion]
 * @returns {Promise<T | null>}
 */
/**
 * @template {{ version: number }} T
 * @param {LaggingStore<unknown>} store
 * @param {() => T | null} read
 * @param {number} [minimumVersion]
 * @returns {Promise<T | null>}
 */
export async function readSecondaryAtMinimumVersion(
  store,
  read,
  minimumVersion
) {
  return minimumVersion === undefined
    ? read()
    : readAtMinimumVersion(
        async () => {
          store.catchUp()
          return read()
        },
        minimumVersion,
        CATCH_UP_BUDGET
      )
}

/**
 * An in-memory store whose reads lag its writes, as reads from a MongoDB
 * secondary do. Every write goes to the primary, and the secondary catches up
 * with all of them, inserts and deletes included, only when a reader waiting
 * for a version calls `catchUp` or a test calls `settled`. It never catches up
 * by itself, so no wait between a write and a read can hide a read that
 * misses the write.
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

  const catchUp = () => {
    secondary = structuredClone(primary)
    storesBehind.delete(catchUp)
  }

  return {
    primary,
    secondary: () => secondary,
    write: (change) => {
      const result = change(primary)
      storesBehind.add(catchUp)
      return result
    },
    catchUp
  }
}
