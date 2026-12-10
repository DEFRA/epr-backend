import { settled } from '#common/helpers/lagging-store.js'

/**
 * Seeds the system logs a test needs to exist, in order, and waits until every
 * one of them can be read, so the test body reads them as usual.
 *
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
