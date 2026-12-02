/** @import { FlagKey, OverseasSiteInvestigationFlag, OverseasSiteInvestigationFlagsRepositoryFactory } from './port.js' */

/** @param {FlagKey} key */
const storageKeyOf = ({ organisationNumber, registrationNumber, orsId }) =>
  JSON.stringify([organisationNumber, registrationNumber, orsId])

/**
 * Compares the UTF-8 bytes, the way MongoDB orders strings, rather than by
 * locale.
 *
 * @param {string} a
 * @param {string} b
 */
const compareText = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))

/**
 * @param {FlagKey} a
 * @param {FlagKey} b
 */
const byKey = (a, b) =>
  compareText(a.registrationNumber, b.registrationNumber) ||
  compareText(a.orsId, b.orsId)

/**
 * An in-memory overseas site investigation flags repository. Every repository
 * the factory makes shares one store.
 *
 * @returns {OverseasSiteInvestigationFlagsRepositoryFactory}
 */
export const createInMemoryOverseasSiteInvestigationFlagsRepository = () => {
  /** @type {Map<string, OverseasSiteInvestigationFlag>} */
  const flags = new Map()

  return () => ({
    create: async (flag) => {
      const storageKey = storageKeyOf(flag)
      if (flags.has(storageKey)) {
        return { outcome: 'flag-exists' }
      }
      flags.set(storageKey, structuredClone(flag))
      return { outcome: 'created' }
    },

    remove: async (key) => ({ removed: flags.delete(storageKeyOf(key)) }),

    list: async () => structuredClone([...flags.values()].sort(byKey))
  })
}
