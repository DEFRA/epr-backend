/**
 * Inserts the system logs a test needs, in order, and waits until every one can be read.
 * @param {{ insert(systemLog: SystemLog): Promise<void> }} repository
 * @param {Pick<LaggingStores, 'settled'>} laggingStores - the test's lagging stores, which hold the repository's stores
 * @param {...SystemLog} systemLogs
 */
export const seedSystemLogs = async (
  repository,
  laggingStores,
  ...systemLogs
) => {
  for (const systemLog of systemLogs) {
    await repository.insert(systemLog)
  }
  await laggingStores.settled()
}

/** @import { SystemLog } from '../port.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
