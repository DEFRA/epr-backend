/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { TypedLogger } from '#common/hapi-types.js' */

/**
 * An address as a person saw it. A service may hold any of its fields blank,
 * so only the fields it holds are present.
 *
 * @typedef {{
 *   line1?: string
 *   line2?: string
 *   townOrCity?: string
 *   stateOrRegion?: string
 *   postcode?: string
 *   country?: string
 * }} SiteAddress
 */

/**
 * The details of a site as the person deciding saw them. A name or category
 * the registration left blank is empty.
 *
 * @typedef {{
 *   name: string
 *   packagingWasteCategory: string
 *   address: SiteAddress
 * }} SiteAsSeen
 */

/**
 * One copy of the registration service site, on one application. The
 * registration service names an application by its year and, once it is
 * submitted, its reference. A `siteId` is unique only within one application.
 *
 * @typedef {SiteAsSeen & {
 *   year: number
 *   applicationReference?: string
 *   siteId: number
 *   orsId?: string
 * }} CounterpartCopy
 */

/**
 * @typedef {{ id: string, email: string, name?: string }} DecisionMaker
 */

/**
 * A 2026 overseas site, named by its organisation, its registration and its
 * 2026 ORS ID.
 *
 * @typedef {{
 *   organisationNumber: OrganisationNumber
 *   registrationNumber: RegistrationNumber
 *   orsId: string
 * }} DecisionKey
 */

/**
 * A person's answer to which registration service site a 2026 overseas site
 * is. An empty counterpart means the site has none, and an empty reason means
 * the person gave none.
 *
 * @typedef {DecisionKey & {
 *   site: SiteAsSeen
 *   counterpart: CounterpartCopy[]
 *   reason: string
 *   decidedBy: DecisionMaker
 *   decidedAt: Date
 * }} OverseasSiteMatchDecision
 */

/**
 * A person's change to a decision. It names who changed it and when, and only
 * the parts of the answer it changes.
 *
 * @typedef {Partial<Pick<OverseasSiteMatchDecision, 'site' | 'counterpart' | 'reason'>>
 *   & Pick<OverseasSiteMatchDecision, 'decidedBy' | 'decidedAt'>} DecisionChange
 */

/**
 * A site holds one decision, so `create` refuses a second. `change` gives the
 * changed decision, or `null` when the site has none. `list` gives every
 * decision, by registration number and then by ORS ID.
 *
 * @typedef {{
 *   create: (decision: OverseasSiteMatchDecision) => Promise<{ created: boolean }>
 *   change: (key: DecisionKey, change: DecisionChange) => Promise<OverseasSiteMatchDecision | null>
 *   find: (key: DecisionKey) => Promise<OverseasSiteMatchDecision | null>
 *   remove: (key: DecisionKey) => Promise<{ removed: boolean }>
 *   list: () => Promise<OverseasSiteMatchDecision[]>
 * }} OverseasSiteMatchDecisionsRepository
 */

/** @typedef {(logger: TypedLogger) => OverseasSiteMatchDecisionsRepository} OverseasSiteMatchDecisionsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
