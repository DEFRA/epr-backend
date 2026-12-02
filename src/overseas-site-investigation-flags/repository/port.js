/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { TypedLogger } from '#common/hapi-types.js' */

/**
 * @typedef {{ id: string, email: string, name?: string }} Flagger
 */

/**
 * A 2026 overseas site, named by its organisation, its registration and its
 * 2026 ORS ID.
 *
 * @typedef {{
 *   organisationNumber: OrganisationNumber
 *   registrationNumber: RegistrationNumber
 *   orsId: string
 * }} FlagKey
 */

/**
 * A service maintainer's note that a 2026 overseas site needs investigating.
 *
 * @typedef {FlagKey & {
 *   note: string
 *   flaggedBy: Flagger
 *   flaggedAt: Date
 * }} OverseasSiteInvestigationFlag
 */

/**
 * What became of a create. A site holds one flag.
 *
 * @typedef {{ outcome: 'created' | 'flag-exists' }} CreateResult
 */

/**
 * `list` gives every flag, by registration number and then by ORS ID.
 *
 * @typedef {{
 *   create: (flag: OverseasSiteInvestigationFlag) => Promise<CreateResult>
 *   remove: (key: FlagKey) => Promise<{ removed: boolean }>
 *   list: () => Promise<OverseasSiteInvestigationFlag[]>
 * }} OverseasSiteInvestigationFlagsRepository
 */

/** @typedef {(logger: TypedLogger) => OverseasSiteInvestigationFlagsRepository} OverseasSiteInvestigationFlagsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
