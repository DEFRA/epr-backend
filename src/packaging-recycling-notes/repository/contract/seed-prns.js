/**
 * Creates the PRNs a test needs, in order, and waits until every one can be read.
 * @param {{ create(prn: Omit<PackagingRecyclingNote, 'id'>): Promise<PackagingRecyclingNote> }} repository
 * @param {{ settled: () => Promise<void> }} laggingStores - the test's lagging
 *   stores, which hold the repository's stores
 * @param {...Omit<PackagingRecyclingNote, 'id'>} prns
 * @returns {Promise<PackagingRecyclingNote[]>} the PRNs as created, ids included
 */
export const seedPrns = async (repository, laggingStores, ...prns) => {
  const created = []
  for (const prn of prns) {
    created.push(await repository.create(prn))
  }
  await laggingStores.settled()
  return created
}

/** @import { PackagingRecyclingNote } from '#packaging-recycling-notes/domain/model.js' */
