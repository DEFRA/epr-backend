/**
 * Seeds a summary log a test needs to exist, and waits until it can be read,
 * so the test body reads it as usual. Resolves the summary log as stored.
 *
 * @template T
 * @param {{
 *   insert(id: string, summaryLog: object): Promise<number>,
 *   findById(id: string, minimumVersion: number): Promise<T>
 * }} repository
 * @param {string} id
 * @param {object} summaryLog
 * @returns {Promise<T>}
 */
export const seedSummaryLog = async (repository, id, summaryLog) => {
  const version = await repository.insert(id, summaryLog)
  return repository.findById(id, version)
}

/**
 * Seeds an update to a summary log a test needs, and waits until it can be
 * read, so the test body reads it as usual. Resolves the summary log as
 * stored.
 *
 * @template T
 * @param {{
 *   update(id: string, version: number, updates: object): Promise<{ version: number }>,
 *   findById(id: string, minimumVersion: number): Promise<T>
 * }} repository
 * @param {string} id
 * @param {number} version
 * @param {object} updates
 * @returns {Promise<T>}
 */
export const seedSummaryLogUpdate = async (
  repository,
  id,
  version,
  updates
) => {
  const written = await repository.update(id, version, updates)
  return repository.findById(id, written.version)
}
