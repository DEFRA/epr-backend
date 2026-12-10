import { settled } from '#common/helpers/lagging-store.js'

/**
 * Seeds the overseas sites a test needs to exist, in order, and waits until
 * every one of them can be read, so the test body reads them as usual.
 *
 * @param {{ create(site: Omit<OverseasSite, 'id'>): Promise<OverseasSite> }} repository
 * @param {...Omit<OverseasSite, 'id'>} sites
 * @returns {Promise<OverseasSite[]>} the sites as created, ids included
 */
export const seedOverseasSites = async (repository, ...sites) => {
  const created = []
  for (const site of sites) {
    created.push(await repository.create(site))
  }
  await settled()
  return created
}

/** @import { OverseasSite } from '../port.js' */
