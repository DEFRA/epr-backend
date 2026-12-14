import { settled } from '#common/helpers/lagging-store.js'

/**
 * Inserts the system logs a test needs, in order, and waits until every one can be read.
 * @param {{ insert(systemLog: SystemLog): Promise<void> }} repository
 * @param {...SystemLog} systemLogs
 */
export const seedSystemLogs = async (repository, ...systemLogs) => {
  for (const systemLog of systemLogs) {
    await repository.insert(systemLog)
  }
  await settled()
}

/** @import { SystemLog } from '../port.js' */
