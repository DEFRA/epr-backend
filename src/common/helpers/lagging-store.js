// Node's own timers, which keep running when a test fakes timers.
import { setImmediate } from 'node:timers'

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

/** The test assumes time passed between a write and a later read, and could in principle fail without it. */
export const timePassesBetweenRequests = () => settled()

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
