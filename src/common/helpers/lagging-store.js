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

/**
 * @typedef {{
 *   createStore: <T>(primary: T) => LaggingStore<T>,
 *   settled: () => Promise<void>,
 *   timePassesBetweenRequests: () => Promise<void>
 * }} Replication
 */

/**
 * A store caught up with every write holds every version written so far, so a
 * read that still misses its version would never see it, however long it
 * waited.
 */
const CAUGHT_UP = { budgetMs: 0 }

/**
 * @param {{ version: number } | null} found
 * @param {number} minimumVersion
 */
const holdsVersion = (found, minimumVersion) =>
  found !== null && found.version >= minimumVersion

/**
 * Reads from a lagging store's secondary at `minimumVersion` or later, as
 * `readAtMinimumVersion` does. A read whose version the secondary lacks
 * catches the whole store up, and fails at once if the version is still
 * missing. Later reads from the store then see every write made so far, which
 * is more than a MongoDB secondary promises. A read whose version the
 * secondary already holds leaves later writes behind. A read with no minimum
 * version reads once, and still lags.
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
  const found = read()
  if (minimumVersion === undefined || holdsVersion(found, minimumVersion)) {
    return found
  }
  store.catchUp()
  return readAtMinimumVersion(async () => read(), minimumVersion, CAUGHT_UP)
}

/**
 * Replication for the lagging stores one test makes, so the test can release
 * them and no other test's stores. A store whose test never releases it
 * catches up only when a reader waits for a version.
 *
 * @returns {Replication}
 */
export const createReplication = () => {
  /** @type {Set<() => void>} */
  const storesBehind = new Set()

  /**
   * Catches every store in this replication up with the writes made so far.
   * A unit or contract test waits for it to arrange set-up that had already
   * settled before the behaviour under test, or to check what a write stored
   * where the write does not return what the test needs. Production code never
   * calls it: it waits for the version it needs, as it must against MongoDB.
   */
  const settled = async () => {
    for (const catchUp of storesBehind) {
      catchUp()
    }
  }

  /**
   * An in-memory store whose reads lag its writes, as reads from a MongoDB
   * secondary do. Every write goes to the primary, and the secondary catches
   * up with all of them, inserts and deletes included, only when a reader
   * waiting for a version calls `catchUp` or the test calls `settled`. It never
   * catches up by itself, so no wait between a write and a read can hide a
   * read that misses the write. A versioned read that catches the store up
   * does release every write made so far, as `readSecondaryAtMinimumVersion`
   * says.
   *
   * An in-memory adapter checks a write against `primary`, makes it through
   * `write`, and serves every read from `secondary()`. Code that reads its own
   * write must wait for it, as it must against MongoDB.
   *
   * @template T
   * @param {T} primary - the store's contents, such as a Map or an array,
   *   which the store keeps and changes in place
   * @returns {LaggingStore<T>}
   */
  const createStore = (primary) => {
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

  return {
    createStore,
    settled,
    /**
     * Stands for time passing between two requests, which a test through the
     * server needs before a later request, or the test itself, can see what
     * an earlier request wrote. Production code never calls it.
     */
    timePassesBetweenRequests: settled
  }
}
