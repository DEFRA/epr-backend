import { FROM_PRIMARY } from '#common/helpers/from-primary.js'
import { writeAtVersion } from '#common/helpers/write-at-version.js'
import {
  mapDocumentWithCurrentStatuses,
  organisationNumberNotFound,
  prepareLink,
  storedOrgId,
  versionConflict
} from './helpers.js'
import { validateUsers } from './schema/index.js'

/** @import { Collection } from 'mongodb' */
/** @import { Organisation } from '#domain/organisations/model.js' */
/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */

/**
 * Throws the reason no organisation matched `{ orgId, version }`: 404 when
 * the organisation does not exist, 409 when it is at another version.
 *
 * @param {Collection} collection
 * @param {OrganisationNumber} organisationNumber
 * @param {number} version
 * @returns {Promise<never>}
 */
const throwMissing = async (collection, organisationNumber, version) => {
  const current = await collection.findOne(
    { orgId: storedOrgId(organisationNumber) },
    { ...FROM_PRIMARY, projection: { version: 1 } }
  )
  if (!current) {
    throw organisationNumberNotFound(organisationNumber)
  }
  throw versionConflict(version, current.version)
}

/**
 * Reads the organisation to update at `version`. Throws 404 when the
 * organisation does not exist and 409 when it is at another version.
 *
 * @param {Collection} collection
 * @param {OrganisationNumber} organisationNumber
 * @param {number} version
 * @returns {Promise<Organisation>}
 */
const findAtVersion = async (collection, organisationNumber, version) => {
  const existing = await collection.findOne(
    { orgId: storedOrgId(organisationNumber), version },
    FROM_PRIMARY
  )
  if (!existing) {
    return throwMissing(collection, organisationNumber, version)
  }
  return mapDocumentWithCurrentStatuses(existing)
}

/**
 * Applies a targeted update to the organisation at `version`, and returns the
 * version written. Throws 404 when the organisation does not exist and 409
 * when it is at another version.
 *
 * @param {Collection} collection
 * @param {OrganisationNumber} organisationNumber
 * @param {number} version
 * @param {object} update - a MongoDB update document
 * @returns {Promise<number>}
 */
const updateAtVersion = async (
  collection,
  organisationNumber,
  version,
  update
) => {
  const written = await writeAtVersion(collection, {
    filter: { orgId: storedOrgId(organisationNumber) },
    version,
    update,
    options: { projection: { version: 1 } },
    readOptions: { ...FROM_PRIMARY, projection: { version: 1 } },
    conflict: (currentVersion) => versionConflict(version, currentVersion)
  })
  if (!written) {
    throw organisationNumberNotFound(organisationNumber)
  }
  return written.version
}

/** @param {Collection} collection */
export const performLinkDefraOrganisation =
  (collection) =>
  async (organisationNumber, version, linkedDefraOrganisation) => {
    const existing = await findAtVersion(
      collection,
      organisationNumber,
      version
    )
    const link = prepareLink(existing, linkedDefraOrganisation)
    return updateAtVersion(collection, organisationNumber, version, {
      $set: { linkedDefraOrganisation: link.linkedDefraOrganisation },
      ...(link.statusHistoryEntry && {
        $push: { statusHistory: link.statusHistoryEntry }
      })
    })
  }

/** @param {Collection} collection */
export const performUnlinkDefraOrganisation =
  (collection) => async (organisationNumber, version) =>
    updateAtVersion(collection, organisationNumber, version, {
      $unset: { linkedDefraOrganisation: '' }
    })

/** @param {Collection} collection */
export const performReplaceUsers =
  (collection) => async (organisationNumber, version, users) =>
    updateAtVersion(collection, organisationNumber, version, {
      $set: { users: validateUsers(users) }
    })
