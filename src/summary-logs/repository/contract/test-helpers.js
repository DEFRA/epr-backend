import { waitForVersion } from '#common/helpers/polling/wait-for-version.js'

// Re-export from shared location for backwards compatibility with tests
export { waitForVersion }

/**
 * Seeds a summary log a test needs to exist, and waits until it can be read,
 * so the test body reads it as usual.
 *
 * @param {{
 *   insert(id: string, summaryLog: object): Promise<number>,
 *   findById(id: string, minimumVersion: number): Promise<unknown>
 * }} repository
 * @param {string} id
 * @param {object} summaryLog
 */
export const seedSummaryLog = async (repository, id, summaryLog) => {
  const version = await repository.insert(id, summaryLog)
  await repository.findById(id, version)
}
