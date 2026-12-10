/** @import {Organisation} from '#domain/organisations/model.js' */
/** @import { OrganisationsRepositoryFactory } from './port.js' */
/** @import { NumberHolder, WriteOperation } from './helpers.js' */

import Boom from '@hapi/boom'
import {
  LINKABLE_ORGANISATION_STATUSES,
  USER_ROLES
} from '#domain/organisations/model.js'
import { validateId, validateOrganisationInsert } from './schema/index.js'
import {
  createInitialStatusHistory,
  duplicateKeyConflict,
  mapDocumentWithCurrentStatuses,
  organisationNumberOfStored,
  prepareForReplace,
  storedOrgId,
  toStoredFields,
  toStoredOrganisation,
  UNIQUE_NUMBER_FIELDS,
  versionConflict
} from './helpers.js'
import { getCurrentStatus } from './status.js'
import {
  performLinkDefraOrganisation,
  performReplaceUsers,
  performUnlinkDefraOrganisation
} from './inmemory.targeted-updates.js'
import { CURRENT_SCHEMA_VERSION } from '#repositories/organisations/schema/helpers.js'
import { createLaggingStore, settled } from '#common/helpers/lagging-store.js'
import { readAtMinimumVersion } from '#common/helpers/polling/read-at-minimum-version.js'

/** @import { LaggingStore } from '#common/helpers/lagging-store.js' */
/** @typedef {LaggingStore<Object[]>} OrganisationStore */

/**
 * The secondary catches up on the next tick, so a version that has not
 * arrived within this budget never will.
 */
const CONSISTENCY_BUDGET = { budgetMs: 25, firstWaitMs: 1 }

const initializeItems = (items) =>
  items?.map((item) => ({
    ...item,
    statusHistory: createInitialStatusHistory()
  })) || []

/**
 * Stands in for the unique indexes the MongoDB adapter holds on each number,
 * which span organisations.
 *
 * @param {Array<NumberHolder & { _id: string }>} storage
 * @param {string} id - the organisation being written
 * @param {NumberHolder} organisation - as it will be stored
 * @param {WriteOperation} operation
 */
const assertNumbersUnheldElsewhere = (storage, id, organisation, operation) => {
  const others = storage.filter((org) => org._id !== id)

  for (const { items, field, label, numbersOf } of UNIQUE_NUMBER_FIELDS) {
    const heldElsewhere = new Set(others.flatMap(numbersOf))
    const repeated = numbersOf(organisation).find(
      (number) => typeof number === 'string' && heldElsewhere.has(number)
    )

    if (repeated) {
      throw duplicateKeyConflict({
        operation,
        id,
        conflictFields: `${items}.${field}`,
        reason: `fields=${items}.${field}`,
        heldNumber: { label, number: repeated }
      })
    }
  }
}

/**
 * Stands in for the MongoDB adapter's unique index on orgId.
 *
 * @param {Array<{ _id: string, orgId: number }>} storage
 * @param {string} id - the organisation being written
 * @param {number} orgId - as it will be stored
 * @param {WriteOperation} operation
 */
const assertOrgIdUnheldElsewhere = (storage, id, orgId, operation) => {
  if (storage.some((org) => org._id !== id && org.orgId === orgId)) {
    throw duplicateKeyConflict({
      operation,
      id,
      conflictFields: 'orgId',
      reason: 'fields=orgId'
    })
  }
}

/** @param {OrganisationStore} store */
const performInsert = (store) => async (organisation) => {
  const storage = store.primary
  const validated = validateOrganisationInsert(toStoredFields(organisation))
  const { id, ...orgFields } = validated

  const existing = storage.find((o) => o._id === id)
  if (existing) {
    throw Boom.conflict(`Organisation with ${id} already exists`)
  }

  assertOrgIdUnheldElsewhere(storage, id, orgFields.orgId, 'inserting')
  const registrations = initializeItems(orgFields.registrations)
  const accreditations = initializeItems(orgFields.accreditations)
  assertNumbersUnheldElsewhere(
    storage,
    id,
    { registrations, accreditations },
    'inserting'
  )

  const newOrg = structuredClone({
    _id: id,
    version: 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    statusHistory: createInitialStatusHistory(),
    users: [],
    ...orgFields,
    registrations,
    accreditations
  })

  store.write((primary) => primary.push(newOrg))
}

/** @param {OrganisationStore} store */
const performReplace = (store) => async (id, version, updates) => {
  const storage = store.primary
  const validatedId = validateId(id)

  const existingIndex = storage.findIndex((o) => o._id === validatedId)
  const existing = storage[existingIndex]

  if (existingIndex === -1) {
    throw Boom.notFound(`Organisation with id ${validatedId} not found`)
  }

  if (existing.version !== version) {
    throw versionConflict(version, existing.version)
  }

  const replaced = prepareForReplace(
    mapDocumentWithCurrentStatuses(structuredClone(existing)),
    updates
  )

  assertOrgIdUnheldElsewhere(storage, existing._id, replaced.orgId, 'updating')
  assertNumbersUnheldElsewhere(storage, existing._id, replaced, 'updating')
  store.write((primary) => {
    primary[existingIndex] = { _id: existing._id, ...replaced }
  })
  return replaced.version
}

/**
 * Reads the one organisation `predicate` matches at `minimumVersion` or later,
 * as `readAtMinimumVersion` does. Each read at a minimum version first lets
 * the store catch up, so a retry never runs ahead of the catch-up, however
 * long the event loop is blocked. A read with no minimum version still lags.
 *
 * @param {OrganisationStore} store
 * @param {(org: Object) => boolean} predicate
 * @param {number} [minimumVersion]
 */
const findOneAtMinimumVersion = async (store, predicate, minimumVersion) => {
  const findInSecondary = () => store.secondary().find(predicate) ?? null
  const found =
    minimumVersion === undefined
      ? findInSecondary()
      : await readAtMinimumVersion(
          async () => {
            await settled()
            return findInSecondary()
          },
          minimumVersion,
          CONSISTENCY_BUDGET
        )
  return found && mapDocumentWithCurrentStatuses(structuredClone(found))
}

/** @param {OrganisationStore} store */
const performFindById = (store) => async (id, minimumVersion) => {
  try {
    validateId(id)
  } catch {
    throw Boom.notFound(`Organisation with id ${id} not found`)
  }

  const found = await findOneAtMinimumVersion(
    store,
    (o) => o._id === id,
    minimumVersion
  )
  if (!found) {
    throw Boom.notFound(`Organisation with id ${id} not found`)
  }
  return found
}

/** @returns {import('./linking-port.js').OrganisationSummary} */
const toOrganisationSummary = (org) => ({
  id: org._id.toString(),
  organisationNumber: organisationNumberOfStored(org),
  companyDetails: { name: org.companyDetails.name },
  status: getCurrentStatus(org)
})

/** @returns {import('./linking-port.js').LinkedOrganisationSummary} */
const toLinkedOrganisationSummary = (org) => ({
  ...toOrganisationSummary(org),
  linkedDefraOrganisation: {
    ...structuredClone(org.linkedDefraOrganisation),
    linkedAt: new Date(org.linkedDefraOrganisation.linkedAt).toISOString()
  }
})

/** @param {OrganisationStore} store */
const performFindAllLinked =
  (store) =>
  async (filter = {}) => {
    let matches = store
      .secondary()
      .filter((org) => org.linkedDefraOrganisation?.orgId)

    if (filter.name) {
      const nameLower = filter.name.toLowerCase()
      matches = matches.filter((org) =>
        org.companyDetails.name.toLowerCase().includes(nameLower)
      )
    }

    return matches.map(toLinkedOrganisationSummary)
  }

/**
 * @param {OrganisationStore} store
 * @returns {import('./port.js').OrganisationsRepository['findByOrganisationNumbers']}
 */
const performFindByOrganisationNumbers =
  (store) => async (organisationNumbers) => {
    const orgIds = new Set(organisationNumbers.map(storedOrgId))
    return structuredClone(store.secondary())
      .filter((org) => orgIds.has(org.orgId))
      .map((org) => mapDocumentWithCurrentStatuses({ ...org }))
  }

/** @param {OrganisationStore} store */
const performFindByLinkedDefraOrgId = (store) => async (defraOrgId) => {
  const found = store
    .secondary()
    .find((o) => o.linkedDefraOrganisation?.orgId === defraOrgId)

  if (!found) {
    return null
  }

  return toLinkedOrganisationSummary(found)
}

const caseInsensitiveEquals = (a, b) =>
  a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0

/** @param {OrganisationStore} store */
const performFindAllLinkableForUser = (store) => async (email) => {
  const matches = store.secondary().filter((org) => {
    // Must not be linked
    if (org.linkedDefraOrganisation) {
      return false
    }

    // Must be approved, or active but unlinked (re-linkable after unlinking)
    if (!LINKABLE_ORGANISATION_STATUSES.includes(getCurrentStatus(org))) {
      return false
    }

    // User must be an initial user
    const isInitialUser = org.users?.some(
      (user) =>
        caseInsensitiveEquals(user.email, email) &&
        user.roles?.includes(USER_ROLES.INITIAL)
    )

    return isInitialUser
  })

  return matches.map(toOrganisationSummary)
}

/** @param {OrganisationStore} store */
const performFindByOrganisationNumber =
  (store) => (organisationNumber, minimumVersion) =>
    findOneAtMinimumVersion(
      store,
      (o) => o.orgId === storedOrgId(organisationNumber),
      minimumVersion
    )

/** @param {OrganisationStore} store */
const performReplaceRegistrationOverseasSites =
  (store) => async (id, version, registrationId, entries) => {
    const existing = store.primary.find((o) => o._id === id)
    if (!existing) {
      return false
    }

    if (existing.version !== version) {
      return false
    }

    const registration = existing.registrations?.find(
      (r) => r.id === registrationId
    )
    if (!registration) {
      return false
    }

    store.write(() => {
      registration.overseasSites = { ...entries }
      existing.version += 1
    })
    return true
  }

/** @param {OrganisationStore} store */
const performFindAllIds = (store) => async () => {
  const orgs = structuredClone(store.secondary())

  return orgs.reduce(
    (acc, org) => {
      acc.organisations.add(org._id)
      for (const r of org.registrations) {
        acc.registrations.add(r.id)
      }
      for (const a of org.accreditations) {
        acc.accreditations.add(a.id)
      }
      return acc
    },
    {
      organisations: new Set(),
      registrations: new Set(),
      accreditations: new Set()
    }
  )
}

/**
 * @param {OrganisationStore} store
 * @returns {import('./port.js').OrganisationsRepository['findHighestOrganisationNumber']}
 */
const performFindHighestOrganisationNumber = (store) => async () => {
  const storage = store.secondary()
  if (storage.length === 0) {
    return null
  }
  return organisationNumberOfStored(
    storage.reduce(
      (highest, org) => (org.orgId > highest.orgId ? org : highest),
      storage[0]
    )
  )
}

/**
 * @param {Array<{ orgId: number }>} records
 * @param {number} orgId
 */
const removeByOrgId = (records, orgId) => {
  const index = records.findIndex((org) => org.orgId === orgId)
  if (index === -1) {
    return 0
  }
  records.splice(index, 1)
  return 1
}

/**
 * @param {OrganisationStore} store
 * @returns {import('./port.js').OrganisationsRepository['deleteByOrganisationNumber']}
 */
const performDeleteByOrganisationNumber =
  (store) => async (organisationNumber) =>
    store.write((primary) =>
      removeByOrgId(primary, storedOrgId(organisationNumber))
    )

const performFindRegistrationById =
  (findById) => async (organisationId, registrationId, minimumOrgVersion) => {
    const org = await findById(organisationId, minimumOrgVersion)
    const registration = org.registrations?.find((r) => r.id === registrationId)

    if (!registration) {
      throw Boom.notFound(`Registration with id ${registrationId} not found`)
    }

    // Hydrate with accreditation if accreditationId exists
    if (registration.accreditationId) {
      const accreditation = org.accreditations?.find(
        (a) => a.id === registration.accreditationId
      )
      if (accreditation) {
        return structuredClone({
          ...registration,
          accreditation
        })
      }
    }

    return structuredClone(registration)
  }

/**
 * Create an in-memory organisations repository, whose reads lag every write
 * as reads from a MongoDB secondary do. The organisations it starts with are
 * readable at once. It deep-clones on store and on read.
 *
 * @param {Organisation[]} [initialOrganisations=[]]
 * @returns {OrganisationsRepositoryFactory}
 */
export const createInMemoryOrganisationsRepository = (
  initialOrganisations = []
) => {
  const storage = initialOrganisations.map(({ id, ...rest }) => ({
    _id: id,
    ...toStoredOrganisation(rest)
  }))
  storage.forEach(({ _id, orgId }, index) =>
    assertOrgIdUnheldElsewhere(storage.slice(0, index), _id, orgId, 'inserting')
  )

  /** @type {OrganisationStore} */
  const store = createLaggingStore(storage)

  return () => {
    const findById = performFindById(store)

    return {
      insert: performInsert(store),
      replace: performReplace(store),
      linkDefraOrganisation: performLinkDefraOrganisation(store),
      unlinkDefraOrganisation: performUnlinkDefraOrganisation(store),
      replaceUsers: performReplaceUsers(store),
      findAllLinked: performFindAllLinked(store),
      findAllIds: performFindAllIds(store),
      findById,
      findByOrganisationNumbers: performFindByOrganisationNumbers(store),
      findByLinkedDefraOrgId: performFindByLinkedDefraOrgId(store),
      findAllLinkableForUser: performFindAllLinkableForUser(store),
      findByOrganisationNumber: performFindByOrganisationNumber(store),
      findHighestOrganisationNumber:
        performFindHighestOrganisationNumber(store),
      deleteByOrganisationNumber: performDeleteByOrganisationNumber(store),
      replaceRegistrationOverseasSites:
        performReplaceRegistrationOverseasSites(store),
      findRegistrationById: performFindRegistrationById(findById),
      // Test-only method to access internal storage (not part of the port interface)
      _getStorageForTesting: () => storage
    }
  }
}
