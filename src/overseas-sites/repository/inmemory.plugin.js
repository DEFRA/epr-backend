import { isNil } from '#common/helpers/is-nil.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { portAdapter } from '#plugins/port-adapter.js'
import { ObjectId } from 'mongodb'
import { validateOverseasSiteInsert } from './validation.js'

/** @import { OverseasSite, FindByPropertiesParams } from './port.js' */

/** @import { LaggingStore, LaggingStores } from '#common/helpers/lagging-store.js' */

/** @typedef {LaggingStore<Map<string, OverseasSite>>} Storage */

/**
 * @param {Storage} storage
 * @returns {(id: string) => Promise<OverseasSite | null>}
 */
const performFindById = (storage) => async (id) => {
  const site = storage.secondary().get(id)
  return site ? structuredClone(site) : null
}

/**
 * @param {Storage} storage
 * @returns {(ids: string[]) => Promise<OverseasSite[]>}
 */
const performFindByIds = (storage) => async (ids) =>
  ids.flatMap((id) => {
    const site = storage.secondary().get(id)
    return site ? [structuredClone(site)] : []
  })

/**
 * @param {Storage} storage
 * @returns {(site: Omit<OverseasSite, 'id'>) => Promise<OverseasSite>}
 */
const performCreate = (storage) => async (site) => {
  const validated = validateOverseasSiteInsert(site)
  const id = new ObjectId().toHexString()
  const siteWithId = { ...validated, id }
  storage.write((primary) => primary.set(id, structuredClone(siteWithId)))
  return structuredClone(siteWithId)
}

/**
 * @param {Storage} storage
 * @returns {(id: string) => Promise<OverseasSite | null>}
 */
const performRemove = (storage) => async (id) => {
  const site = storage.primary.get(id)
  if (!site) {
    return null
  }
  storage.write((primary) => primary.delete(id))
  return structuredClone(site)
}

/**
 * @param {*} a
 * @param {*} b
 */
const nullishEqual = (a, b) => {
  if (isNil(a) && isNil(b)) {
    return true
  }
  return a === b
}

/**
 * @param {*} a
 * @param {*} b
 */
const dateEqual = (a, b) => {
  if (isNil(a) && isNil(b)) {
    return true
  }
  if (isNil(a) || isNil(b)) {
    return false
  }
  return new Date(a).getTime() === new Date(b).getTime()
}

/**
 * @param {import('./port.js').OverseasSiteAddress} a
 * @param {import('./port.js').OverseasSiteAddress} b
 */
const addressEqual = (a, b) =>
  a.line1 === b.line1 &&
  a.townOrCity === b.townOrCity &&
  nullishEqual(a.line2, b.line2) &&
  nullishEqual(a.stateOrRegion, b.stateOrRegion) &&
  nullishEqual(a.postcode, b.postcode)

/**
 * @param {import('./port.js').OverseasSite} site
 * @param {FindByPropertiesParams} properties
 */
const siteMatchesProperties = (site, properties) =>
  site.name === properties.name &&
  site.country === properties.country &&
  addressEqual(site.address, properties.address) &&
  nullishEqual(site.coordinates, properties.coordinates) &&
  dateEqual(site.validFrom, properties.validFrom)

/**
 * @param {Storage} storage
 * @returns {(properties: FindByPropertiesParams) => Promise<OverseasSite | null>}
 */
const performFindByProperties = (storage) => async (properties) => {
  for (const site of storage.secondary().values()) {
    if (siteMatchesProperties(site, properties)) {
      return structuredClone(site)
    }
  }
  return null
}

/**
 * @param {Storage} storage
 * @returns {() => Promise<OverseasSite[]>}
 */
const performFindAll = (storage) => async () =>
  [...storage.secondary().values()].map((site) => structuredClone(site))

/**
 * Create an in-memory overseas sites repository, whose reads lag every write
 * as reads from a MongoDB secondary do. `initialData` can be read straight
 * away.
 *
 * @param {Array<OverseasSite & {_id?: import('mongodb').ObjectId}>} [initialData]
 * @param {LaggingStores} [laggingStores] - the test's lagging stores, which it
 *   releases to let the reads catch up
 */
export function createInMemoryOverseasSitesRepository(
  initialData = [],
  laggingStores = createLaggingStores()
) {
  /** @type {Storage} */
  const storage = laggingStores.createStore(
    new Map(
      initialData.map((site) => {
        const id = site._id?.toString() ?? site.id
        return [id, structuredClone({ ...site, id })]
      })
    )
  )

  return () => ({
    create: performCreate(storage),
    findAll: performFindAll(storage),
    findById: performFindById(storage),
    findByIds: performFindByIds(storage),
    findByProperties: performFindByProperties(storage),
    remove: performRemove(storage)
  })
}

/**
 * The in-memory adapter for the overseas sites repository, which the test
 * server registers.
 *
 * @param {OverseasSite[]} [initialSites]
 * @param {LaggingStores} [laggingStores]
 */
export function createInMemoryOverseasSitesRepositoryPlugin(
  initialSites,
  laggingStores
) {
  const repository = createInMemoryOverseasSitesRepository(
    initialSites,
    laggingStores
  )()

  return portAdapter({
    provides: 'overseasSitesRepository',
    needs: [],
    build: () => () => repository
  })
}
