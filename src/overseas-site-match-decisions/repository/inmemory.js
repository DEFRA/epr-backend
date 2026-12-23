import { isSameCopy } from '../domain/counterpart.js'

/** @import { Application, CounterpartCopy, DecisionKey, OverseasSiteMatchDecision, OverseasSiteMatchDecisionsRepositoryFactory, OverseasSiteRecord } from './port.js' */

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
 * The site's key and applications, without a person's decision.
 *
 * @param {OverseasSiteRecord} record
 * @returns {OverseasSiteRecord | null}
 */
const withoutDecision = ({
  organisationNumber,
  registrationNumber,
  orsId,
  application,
  earlierApplications
}) =>
  application
    ? {
        organisationNumber,
        registrationNumber,
        orsId,
        application,
        ...(earlierApplications ? { earlierApplications } : {})
      }
    : null

/**
 * The applications a site had before this one, from other requests.
 *
 * @param {OverseasSiteRecord | undefined} record
 * @param {Application} application
 */
const applicationsBefore = (record, { requestId }) =>
  record?.application && record.application.requestId !== requestId
    ? [...(record.earlierApplications ?? []), record.application]
    : record?.earlierApplications

/**
 * @param {OverseasSiteRecord | undefined} record
 * @returns {record is OverseasSiteMatchDecision}
 */
const isDecided = (record) => record !== undefined && 'decidedBy' in record

/**
 * An in-memory overseas site match decisions repository. Every repository the
 * factory makes shares one store.
 *
 * @returns {OverseasSiteMatchDecisionsRepositoryFactory}
 */
export const createInMemoryOverseasSiteMatchDecisionsRepository = () => {
  /** @type {Map<string, OverseasSiteRecord>} */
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
        ((isDecided(other) && other.counterpart) || []).some((held) =>
          counterpart.some((copy) => isSameCopy(held, copy))
        )
    )

  return () => ({
    create: async (decision) => {
      const storageKey = storageKeyOf(decision)
      const record = decisions.get(storageKey)
      if (isDecided(record)) {
        return { outcome: 'decision-exists' }
      }
      if (isChosenElsewhere(storageKey, decision.counterpart ?? [])) {
        return { outcome: 'counterpart-already-chosen' }
      }
      decisions.set(storageKey, structuredClone({ ...record, ...decision }))
      return { outcome: 'created' }
    },

    change: async (key, change) => {
      const storageKey = storageKeyOf(key)
      const decision = decisions.get(storageKey)
      if (!isDecided(decision)) {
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

    remove: async (key) => {
      const storageKey = storageKeyOf(key)
      const record = decisions.get(storageKey)
      if (!isDecided(record)) {
        return { removed: false }
      }
      const kept = withoutDecision(record)
      if (kept) {
        decisions.set(storageKey, kept)
      } else {
        decisions.delete(storageKey)
      }
      return { removed: true }
    },

    list: async () => structuredClone([...decisions.values()].sort(byKey)),

    recordApplication: async (key, application) => {
      const storageKey = storageKeyOf(key)
      const held = decisions.get(storageKey)
      const earlierApplications = applicationsBefore(held, application)
      const record = {
        organisationNumber: key.organisationNumber,
        registrationNumber: key.registrationNumber,
        orsId: key.orsId,
        ...held,
        application: structuredClone(application),
        ...(earlierApplications ? { earlierApplications } : {})
      }
      decisions.set(storageKey, record)
      return structuredClone(record)
    }
  })
}
