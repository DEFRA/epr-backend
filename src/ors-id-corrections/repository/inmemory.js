/** @import { CorrectionKey, OrsIdCorrection, OrsIdCorrectionsRepositoryFactory } from './port.js' */

/** @param {CorrectionKey} key */
const storageKeyOf = ({ organisationNumber, registrationNumber }) =>
  JSON.stringify([organisationNumber, registrationNumber])

/**
 * Compares the UTF-8 bytes, the way MongoDB orders strings, rather than by
 * locale.
 *
 * @param {OrsIdCorrection} a
 * @param {OrsIdCorrection} b
 */
const byRegistrationNumber = (a, b) =>
  Buffer.compare(
    Buffer.from(a.registrationNumber),
    Buffer.from(b.registrationNumber)
  )

/**
 * An in-memory ORS ID corrections repository. Every repository the factory
 * makes shares one store.
 *
 * @returns {OrsIdCorrectionsRepositoryFactory}
 */
export const createInMemoryOrsIdCorrectionsRepository = () => {
  /** @type {Map<string, OrsIdCorrection>} */
  const corrections = new Map()

  return () => ({
    create: async (correction) => {
      const storageKey = storageKeyOf(correction)
      if (corrections.has(storageKey)) {
        return { outcome: 'correction-exists' }
      }
      corrections.set(storageKey, structuredClone(correction))
      return { outcome: 'created' }
    },

    complete: async (correction) => {
      const storageKey = storageKeyOf(correction)
      if (corrections.get(storageKey)?.status === 'pending') {
        corrections.set(storageKey, structuredClone(correction))
      }
    },

    remove: async (key) => {
      const storageKey = storageKeyOf(key)
      if (corrections.get(storageKey)?.status === 'pending') {
        corrections.delete(storageKey)
      }
    },

    find: async (key) => {
      const correction = corrections.get(storageKeyOf(key))
      return correction ? structuredClone(correction) : null
    },

    list: async () =>
      structuredClone([...corrections.values()].sort(byRegistrationNumber))
  })
}
