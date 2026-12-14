/**
 * Creates the sites a test needs, in order, and waits until every one can be read.
 * @param {{ create(site: Omit<OverseasSite, 'id'>): Promise<OverseasSite> }} repository
 * @param {{ settled: () => Promise<void> }} laggingStores - the test's lagging
 *   stores, which hold the repository's stores
 * @param {...Omit<OverseasSite, 'id'>} sites
 * @returns {Promise<OverseasSite[]>} the sites as created, ids included
 */
export const seedOverseasSites = async (
  repository,
  laggingStores,
  ...sites
) => {
  const created = []
  for (const site of sites) {
    created.push(await repository.create(site))
  }
  await laggingStores.settled()
  return created
}

/** @import { OverseasSite } from '../port.js' */
