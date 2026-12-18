import { logger } from '#common/helpers/logging/logger.js'
import {
  ACCREDITATION_STATUS,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'
import { siteInfoToLog } from './parsing-common/site.js'
import { isAccreditationForRegistration } from '#forms-submission-data/submission-keys.js'

/** @import {Organisation, OrganisationWithRegistrations} from './types.js' */

function getItemsBySystemReference(items) {
  return items.reduce((itemsMap, item) => {
    itemsMap.set(item.systemReference, [
      ...(itemsMap.get(item.systemReference) ?? []),
      item
    ])
    return itemsMap
  }, new Map())
}

function getOrganisationsById(organisations) {
  return organisations.reduce(
    (orgMap, org) => orgMap.set(org.id, org),
    new Map()
  )
}

const MAX_LOGGED_ITEMS = 10

function logOrganisationsWithoutItems(organisations, propertyName) {
  const orgsWithoutItems = organisations.filter(
    (org) => (org[propertyName] ?? []).length === 0
  )

  if (orgsWithoutItems.length > 0) {
    const shown = orgsWithoutItems.slice(0, MAX_LOGGED_ITEMS)
    const ids = shown.map((org) => org.id).join(', ')
    const remaining = orgsWithoutItems.length - shown.length
    const suffix = remaining > 0 ? ` ...and ${remaining} more` : ''
    logger.info({
      message: `${orgsWithoutItems.length} organisations without ${propertyName}: ${ids}${suffix}`
    })
  }
}

/**
 * Converts an item to the unlinked item format for logging
 * @param {Object} item - The item to convert
 * @returns {Object} Unlinked item with id, systemReference, and orgId
 */
function toUnlinkedItem(item) {
  return {
    id: item.id,
    systemReference: item.systemReference,
    orgId: item.orgId
  }
}

/**
 * Partitions items into matched and unmatched based on orgId matching
 * @param {Array} items - Items to partition
 * @param {Object} org - Organisation to match against
 * @returns {{matched: Array, unmatched: Array}} Partitioned items
 */
function partitionItemsByOrgIdMatch(items, org) {
  return items.reduce(
    (acc, item) => {
      if (item.orgId === org.orgId) {
        acc.matched.push(item)
      } else {
        acc.unmatched.push(item)
      }
      return acc
    },
    { matched: [], unmatched: [] }
  )
}

/**
 * Logs unlinked items as warnings
 * @param {Array} unlinkedItems - Array of unlinked items
 * @param {string} propertyName - Type of items (e.g., 'registrations')
 */
function logUnlinkedItems(unlinkedItems, propertyName) {
  if (unlinkedItems.length === 0) {
    return
  }

  const shown = unlinkedItems.slice(0, MAX_LOGGED_ITEMS)
  const details = shown
    .map(
      (item) =>
        `id=${item.id},systemReference=${item.systemReference},orgId=${item.orgId}`
    )
    .join('; ')
  const remaining = unlinkedItems.length - shown.length
  const suffix = remaining > 0 ? ` ...and ${remaining} more` : ''
  logger.warn({
    message: `${unlinkedItems.length} ${propertyName} not linked to an organisation: ${details}${suffix}`
  })
}

/**
 * Links child items to organisations by systemReference
 * @param {Array} organisations - Array of organisation objects
 * @param {Array} items - Array of items to link (registrations, accreditations, etc.)
 * @param {string} propertyName - Property name to set on organisation (e.g., 'registrations', 'accreditations')
 * @param {Set<string>} systemReferencesRequiringOrgIdMatch - Set of systemReferences that require orgId to match organisation's orgId for linking
 * @returns {Array} Array of organisations with linked items
 */
export function linkItemsToOrganisations(
  organisations,
  items,
  propertyName,
  systemReferencesRequiringOrgIdMatch
) {
  const itemsBySystemReference = getItemsBySystemReference(items)
  const organisationsById = getOrganisationsById(organisations)

  const unlinked = [...itemsBySystemReference].flatMap(
    ([systemReference, itemsPerOrg]) => {
      const org = organisationsById.get(systemReference)

      if (!org) {
        return itemsPerOrg.map(toUnlinkedItem)
      }

      const { matched, unmatched } = systemReferencesRequiringOrgIdMatch.has(
        systemReference
      )
        ? partitionItemsByOrgIdMatch(itemsPerOrg, org)
        : { matched: itemsPerOrg, unmatched: [] }

      org[propertyName] = (org[propertyName] ?? []).concat(matched)
      return unmatched.map(toUnlinkedItem)
    }
  )

  logUnlinkedItems(unlinked, propertyName)
  logOrganisationsWithoutItems(organisations, propertyName)

  return organisations
}

/**
 * Finds accreditations eligible for linking to a registration
 * Filters out approved accreditations to prevent linking to locked records,
 * and accreditations already claimed by another registration
 */
function findEligibleAccreditations(
  registration,
  accreditations,
  claimedAccreditationIds
) {
  return accreditations
    .filter((acc) => acc.status !== ACCREDITATION_STATUS.APPROVED)
    .filter((acc) => !claimedAccreditationIds.has(acc.id))
    .filter((acc) => isAccreditationForRegistration(acc, registration))
}

/**
 * Selects the latest accreditation from a list by formSubmission.time
 */
function selectLatestAccreditation(accreditations) {
  return accreditations.sort(
    (a, b) => b.formSubmission.time - a.formSubmission.time
  )[0]
}

/**
 * The statuses of an accreditation that has been granted. A suspended or
 * cancelled accreditation was approved first, and is still served for its
 * year, so a later application must not take its place.
 */
const GRANTED_ACCREDITATION_STATUSES = new Set([
  ACCREDITATION_STATUS.APPROVED,
  ACCREDITATION_STATUS.SUSPENDED,
  ACCREDITATION_STATUS.CANCELLED
])

/**
 * Checks if a registration is linked to a granted accreditation
 */
function isLinkedToGrantedAccreditation(registration, accreditations) {
  const linkedAccreditation = accreditations.find(
    (acc) => acc.id === registration.accreditationId
  )
  return GRANTED_ACCREDITATION_STATUSES.has(linkedAccreditation?.status)
}

/**
 * Finds registrations that are eligible for linking to accreditations.
 * Excludes registrations already linked to a granted accreditation, so the
 * link is preserved and a later application cannot replace it.
 */
function findRegistrationsToLink(registrations, accreditations) {
  return registrations.filter(
    (registration) =>
      !isLinkedToGrantedAccreditation(registration, accreditations)
  )
}

function getClaimedAccreditationIds(registrations) {
  return new Set(registrations.flatMap((reg) => reg.accreditationId ?? []))
}

function claimAccreditationForRegistration(
  registration,
  accreditations,
  claimedAccreditationIds,
  organisation
) {
  const matchedAccreditations = findEligibleAccreditations(
    registration,
    accreditations,
    claimedAccreditationIds
  )

  if (matchedAccreditations.length === 0) {
    return
  }

  const latestMatchedAccreditation = selectLatestAccreditation(
    matchedAccreditations
  )
  registration.accreditationId = latestMatchedAccreditation.id
  claimedAccreditationIds.add(latestMatchedAccreditation.id)

  if (matchedAccreditations.length > 1) {
    logger.warn({
      message:
        `Multiple accreditations match registration, picking latest by formSubmission.time: ` +
        `orgId=${organisation.orgId},orgDbId=${organisation.id},` +
        `registration=[${formatRegistrationDetails(registration)}],` +
        `selected accreditation=[${formatAccreditationDetails(latestMatchedAccreditation)}]`
    })
  }
}

function linkAccreditationsForOrg(organisation) {
  const accreditations = organisation.accreditations ?? []
  const registrations = organisation.registrations ?? []

  const registrationsToLink = findRegistrationsToLink(
    registrations,
    accreditations
  )

  const claimedAccreditationIds = getClaimedAccreditationIds(registrations)

  registrationsToLink.forEach((registration) =>
    claimAccreditationForRegistration(
      registration,
      accreditations,
      claimedAccreditationIds,
      organisation
    )
  )

  logUnlinkedAccreditations(organisation)
}

function formatAccreditationDetails(accreditation) {
  const siteInfo =
    accreditation.wasteProcessingType === WASTE_PROCESSING_TYPE.REPROCESSOR
      ? `,${siteInfoToLog(accreditation.site)}`
      : ''
  return `id=${accreditation.id},type=${accreditation.wasteProcessingType},material=${accreditation.material}${siteInfo}`
}

function formatRegistrationDetails(registration) {
  const siteInfo =
    registration.wasteProcessingType === WASTE_PROCESSING_TYPE.REPROCESSOR
      ? `,${siteInfoToLog(registration.site)}`
      : ''
  return `id=${registration.id},type=${registration.wasteProcessingType},material=${registration.material}${siteInfo}`
}

function logUnlinkedAccreditations(organisation) {
  const registrations = organisation.registrations ?? []
  const accreditations = organisation.accreditations ?? []
  const linkedRegistrations = registrations.filter(
    (reg) => reg.accreditationId !== undefined
  )
  const unlinkedRegistrations = registrations.filter(
    (reg) => reg.accreditationId === undefined
  )

  const linkedAccreditationIds = new Set(
    linkedRegistrations.map((reg) => reg.accreditationId)
  )
  const unlinkedAccreditations = accreditations.filter(
    (acc) => !linkedAccreditationIds.has(acc.id)
  )

  if (unlinkedAccreditations.length === 0) {
    return
  }

  const shownAcc = unlinkedAccreditations.slice(0, MAX_LOGGED_ITEMS)
  const remainingAcc = unlinkedAccreditations.length - shownAcc.length
  const unlinkedAccDetails =
    shownAcc.map((item) => formatAccreditationDetails(item)).join(';') +
    (remainingAcc > 0 ? `; ...and ${remainingAcc} more` : '')

  const shownReg = unlinkedRegistrations.slice(0, MAX_LOGGED_ITEMS)
  const remainingReg = unlinkedRegistrations.length - shownReg.length
  const unlinkedRegDetails =
    shownReg.map((item) => formatRegistrationDetails(item)).join(';') +
    (remainingReg > 0 ? `; ...and ${remainingReg} more` : '')

  const message =
    `Organisation has accreditations that cant be linked to registrations: ` +
    `orgId=${organisation.orgId},orgDbId=${organisation.id},` +
    `unlinked accreditations count=${unlinkedAccreditations.length},` +
    `unlinked accreditations=[${unlinkedAccDetails}],` +
    `unlinked registrations=[${unlinkedRegDetails}]`

  logger.warn({ message })
}

/**
 * @param {any[]} organisations
 * @param {string} propertyName
 * @param {(item: any) => boolean} [filter]
 */
function countItems(organisations, propertyName, filter = () => true) {
  return organisations.flatMap((org) => org[propertyName] ?? []).filter(filter)
    .length
}

function getLinkedRegCount(organisations) {
  return countItems(
    organisations,
    'registrations',
    (reg) => reg.accreditationId !== undefined
  )
}

function getLinkedAccCount(organisations) {
  return new Set(
    organisations
      .flatMap((org) => org.registrations ?? [])
      .map((reg) => reg.accreditationId)
      .filter(Boolean)
  ).size
}

/**
 * Link registrations to accreditations
 *
 * @param {OrganisationWithRegistrations[]} organisations
 * @returns {Organisation[]}
 */
export function linkRegistrationToAccreditations(organisations) {
  const accCount = countItems(organisations, 'accreditations')
  organisations.forEach((org) => linkAccreditationsForOrg(org))

  const linkedRegCount = getLinkedRegCount(organisations)
  const linkedAccCount = getLinkedAccCount(organisations)
  logger.info({
    message: `Accreditation linking complete: ${linkedAccCount}/${accCount} linked`
  })
  const regCount = countItems(organisations, 'registrations')
  logger.info({
    message: `Registrations : ${linkedRegCount}/${regCount} linked to accreditations`
  })

  return organisations
}
