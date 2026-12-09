/** @import { OrganisationStore } from './inmemory.js' */

import {
  mapDocumentWithCurrentStatuses,
  organisationNumberNotFound,
  prepareLink,
  storedOrgId,
  versionConflict
} from './helpers.js'
import { validateUsers } from './schema/index.js'

/**
 * Finds the stored organisation to update at `version`. Throws 404 when the
 * organisation does not exist and 409 when it is at another version.
 */
const storedAtVersion = (store, organisationNumber, version) => {
  const existing = store.primary.find(
    (o) => o.orgId === storedOrgId(organisationNumber)
  )
  if (!existing) {
    throw organisationNumberNotFound(organisationNumber)
  }
  if (existing.version !== version) {
    throw versionConflict(version, existing.version)
  }
  return existing
}

/**
 * The stored organisation as the MongoDB adapter reads it before an update,
 * so both adapters prepare updates from the same shape.
 */
const asRead = (stored) =>
  mapDocumentWithCurrentStatuses(structuredClone(stored))

/** @param {OrganisationStore} store */
export const performLinkDefraOrganisation =
  (store) => async (organisationNumber, version, linkedDefraOrganisation) => {
    const existing = storedAtVersion(store, organisationNumber, version)
    const link = prepareLink(asRead(existing), linkedDefraOrganisation)

    return store.write(() => {
      existing.linkedDefraOrganisation = structuredClone(
        link.linkedDefraOrganisation
      )
      if (link.statusHistoryEntry) {
        existing.statusHistory.push(link.statusHistoryEntry)
      }
      existing.version += 1
      return existing.version
    })
  }

/** @param {OrganisationStore} store */
export const performUnlinkDefraOrganisation =
  (store) => async (organisationNumber, version) => {
    const existing = storedAtVersion(store, organisationNumber, version)

    return store.write(() => {
      delete existing.linkedDefraOrganisation
      existing.version += 1
      return existing.version
    })
  }

/** @param {OrganisationStore} store */
export const performReplaceUsers =
  (store) => async (organisationNumber, version, users) => {
    const existing = storedAtVersion(store, organisationNumber, version)
    const validated = structuredClone(validateUsers(users))

    return store.write(() => {
      existing.users = validated
      existing.version += 1
      return existing.version
    })
  }
