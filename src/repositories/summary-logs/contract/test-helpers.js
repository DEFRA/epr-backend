import { waitForVersion } from '#common/helpers/polling/wait-for-version.js'

// Re-export from shared location for backwards compatibility with tests
export { waitForVersion }

/**
 * Inserts a summary log and waits until a read finds it, as code that reads
 * its own insert must.
 *
 * @param {{
 *   insert(id: string, summaryLog: object): Promise<unknown>,
 *   findById(id: string): Promise<{ version: number } | null>
 * }} repository
 * @param {string} id
 * @param {object} summaryLog
 */
export const insertReadable = async (repository, id, summaryLog) => {
  await repository.insert(id, summaryLog)
  await waitForVersion(repository, id, 1)
}
