/**
 * Reads a record a test wrote as setup once it reaches `version`. It stands
 * in for setup that had settled before the behaviour under test, because a
 * write shows on a lagging read a moment after it is made.
 *
 * @template Id, T
 * @param {{ findById(id: Id, minimumVersion: number): Promise<T> }} repository
 * @param {Id} id
 * @param {number} version
 * @returns {Promise<T>}
 */
export const readSettledSetup = (repository, id, version) =>
  repository.findById(id, version)
