/** @import { DecisionKey, OverseasSiteMatchDecision, OverseasSiteMatchDecisionsRepositoryFactory } from './port.js' */

/** @param {DecisionKey} key */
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
 * @param {DecisionKey} a
 * @param {DecisionKey} b
 */
const byKey = (a, b) =>
  compareText(a.registrationNumber, b.registrationNumber) ||
  compareText(a.orsId, b.orsId)

/**
 * An in-memory overseas site match decisions repository. Every repository the
 * factory makes shares one store.
 *
 * @returns {OverseasSiteMatchDecisionsRepositoryFactory}
 */
export const createInMemoryOverseasSiteMatchDecisionsRepository = () => {
  /** @type {Map<string, OverseasSiteMatchDecision>} */
  const decisions = new Map()

  return () => ({
    record: async (decision) => {
      const storageKey = storageKeyOf(decision)
      const replaced = decisions.has(storageKey)
      decisions.set(storageKey, structuredClone(decision))
      return { replaced }
    },

    find: async (key) => {
      const decision = decisions.get(storageKeyOf(key))
      return decision ? structuredClone(decision) : null
    },

    remove: async (key) => ({ removed: decisions.delete(storageKeyOf(key)) }),

    list: async () => structuredClone([...decisions.values()].sort(byKey))
  })
}
