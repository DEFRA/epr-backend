/**
 * Creates the sites a test needs, in order, and waits until every one can be read.
 * @param {{ create(site: Omit<OverseasSite, 'id'>): Promise<OverseasSite> }} repository
 * @param {{ settled: () => Promise<void> }} replication - the replication
 *   that owns the repository's stores
 * @param {...Omit<OverseasSite, 'id'>} sites
 * @returns {Promise<OverseasSite[]>} the sites as created, ids included
 */
export const seedOverseasSites = async (repository, replication, ...sites) => {
  const created = []
  for (const site of sites) {
    created.push(await repository.create(site))
  }
  await replication.settled()
  return created
}

/** @import { OverseasSite } from '../port.js' */
