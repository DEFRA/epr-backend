/**
 * Maps each item through `fn` in turn, starting the next only once the one
 * before it has finished, and returns the results in order. For work that
 * must not run all at once, such as reads that would exhaust a connection pool.
 *
 * @template T, R
 * @param {readonly T[]} items
 * @param {(item: T) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
export const mapInSequence = async (items, fn) => {
  /** @type {R[]} */
  const results = []
  for (const item of items) {
    results.push(await fn(item))
  }
  return results
}
