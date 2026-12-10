/** @import {CollatedUser, StoredLinkedDefraOrganisation, Organisation} from '#domain/organisations/model.js' */
/** @import {OrganisationNumber} from '#domain/organisations/numbers.js' */

/**
 * An organisation as the lookups that only name it return it, without its
 * registrations, accreditations or users.
 * @typedef {Pick<Organisation, 'id' | 'organisationNumber' | 'status'> & {
 *   companyDetails: Pick<Organisation['companyDetails'], 'name'>
 * }} OrganisationSummary
 */

/**
 * An {@link OrganisationSummary} of an organisation linked to a Defra
 * organisation, with the link.
 * @typedef {OrganisationSummary & Required<Pick<Organisation, 'linkedDefraOrganisation'>>} LinkedOrganisationSummary
 */

/**
 * An organisation as linking and user management read it: its summary, link,
 * users, status history and the version a write must name.
 * @typedef {OrganisationSummary & Pick<Organisation, 'linkedDefraOrganisation' | 'users' | 'statusHistory' | 'version'>} ManagedOrganisation
 */

/**
 * Linking organisations to Defra ID organisations and managing their users.
 * Kept apart from the administration port, which serves the registration and
 * accreditation context.
 *
 * @typedef {Object} OrganisationLinkingRepository
 * @property {(organisationNumber: OrganisationNumber, version: number, linkedDefraOrganisation: StoredLinkedDefraOrganisation) => Promise<number>} linkDefraOrganisation - Link the organisation to a Defra organisation and make it active, and return the version written. Throws 409 when the stored version is not `version`
 * @property {(organisationNumber: OrganisationNumber, version: number) => Promise<number>} unlinkDefraOrganisation - Remove the organisation's link to a Defra organisation, leaving its status as it is, and return the version written. Throws 409 when the stored version is not `version`
 * @property {(organisationNumber: OrganisationNumber, version: number, users: CollatedUser[]) => Promise<number>} replaceUsers - Replace the organisation's users with `users`, which must be the full list, and return the version written. Throws 409 when the stored version is not `version`
 * @property {(organisationNumber: OrganisationNumber, minimumVersion?: number) => Promise<ManagedOrganisation|null>} findByOrganisationNumber - Find the organisation with this number. With `minimumVersion`, waits for that version to be readable, and throws 500 if it never is
 * @property {(defraOrgId: string) => Promise<LinkedOrganisationSummary|null>} findByLinkedDefraOrgId - Find organisation linked to a Defra organisation ID
 * @property {(filter?: { name?: string }) => Promise<LinkedOrganisationSummary[]>} findAllLinked - Find all organisations linked to a Defra organisation, optionally filtered by name
 * @property {(email: string) => Promise<OrganisationSummary[]>} findAllLinkableForUser - Find unlinked approved organisations where user is an initial user
 */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
