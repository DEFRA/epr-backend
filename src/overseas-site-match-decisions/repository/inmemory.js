import { isSameCopy } from '../domain/counterpart.js'

/** @import { CounterpartCopy, DecisionKey, OverseasSiteMatchDecision, OverseasSiteMatchDecisionsRepositoryFactory } from './port.js' */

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

  /**
   * Whether a decision for a site other than the one the storage key names
   * holds any of the copies.
   *
   * @param {string} storageKey
   * @param {CounterpartCopy[]} counterpart
   */
  const isChosenElsewhere = (storageKey, counterpart) =>
    [...decisions].some(
      ([otherKey, other]) =>
        otherKey !== storageKey &&
        (other.counterpart ?? []).some((held) =>
          counterpart.some((copy) => isSameCopy(held, copy))
        )
    )

  return () => ({
    create: async (decision) => {
      const storageKey = storageKeyOf(decision)
      if (decisions.has(storageKey)) {
        return { outcome: 'decision-exists' }
      }
      if (isChosenElsewhere(storageKey, decision.counterpart ?? [])) {
        return { outcome: 'counterpart-already-chosen' }
      }
      decisions.set(storageKey, structuredClone(decision))
      return { outcome: 'created' }
    },

    change: async (key, change) => {
      const storageKey = storageKeyOf(key)
      const decision = decisions.get(storageKey)
      if (!decision) {
        return { outcome: 'no-decision' }
      }
      if (
        change.counterpart &&
        isChosenElsewhere(storageKey, change.counterpart)
      ) {
        return { outcome: 'counterpart-already-chosen' }
      }
      const changed = { ...decision, ...structuredClone(change) }
      decisions.set(storageKey, changed)
      return { outcome: 'changed', decision: structuredClone(changed) }
    },

    find: async (key) => {
      const decision = decisions.get(storageKeyOf(key))
      return decision ? structuredClone(decision) : null
    },

    remove: async (key) => ({ removed: decisions.delete(storageKeyOf(key)) }),

    list: async () => structuredClone([...decisions.values()].sort(byKey))
  })
}
