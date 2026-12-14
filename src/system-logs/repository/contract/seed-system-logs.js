/**
 * Inserts the system logs a test needs, in order, and waits until every one can be read.
 * @param {{ insert(systemLog: SystemLog): Promise<void> }} repository
 * @param {Pick<Replication, 'settled'>} replication - the replication that owns the repository's stores
 * @param {...SystemLog} systemLogs
 */
export const seedSystemLogs = async (
  repository,
  replication,
  ...systemLogs
) => {
  for (const systemLog of systemLogs) {
    await repository.insert(systemLog)
  }
  await replication.settled()
}

/** @import { SystemLog } from '../port.js' */
/** @import { Replication } from '#common/helpers/lagging-store.js' */
