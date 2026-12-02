/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { TypedLogger } from '#common/hapi-types.js' */

/**
 * One copy of the registration service site, on one application. The
 * registration service names an application by its year and, once it is
 * submitted, its reference. A `siteId` is unique only within one application.
 *
 * @typedef {{
 *   year: number
 *   applicationReference?: string
 *   siteId: number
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
 * the person gave none. A null counterpart means not decided yet: the site
 * needs investigating, and the reason says what.
 *
 * @typedef {DecisionKey & {
 *   counterpart: CounterpartCopy[] | null
 *   reason: string
 *   decidedBy: DecisionMaker
 *   decidedAt: Date
 * }} OverseasSiteMatchDecision
 */

/**
 * A person's change to a decision. It names who changed it and when, and only
 * the parts of the answer it changes.
 *
 * @typedef {Partial<Pick<OverseasSiteMatchDecision, 'counterpart' | 'reason'>>
 *   & Pick<OverseasSiteMatchDecision, 'decidedBy' | 'decidedAt'>} DecisionChange
 */

/**
 * What became of a create. A site holds one decision, and no two decisions
 * choose one copy.
 *
 * @typedef {{ outcome: 'created' | 'decision-exists' | 'counterpart-already-chosen' }} CreateResult
 */

/**
 * What became of a change, with the changed decision when there is one.
 *
 * @typedef {{ outcome: 'changed', decision: OverseasSiteMatchDecision }
 *   | { outcome: 'no-decision' }
 *   | { outcome: 'counterpart-already-chosen' }} ChangeResult
 */

/**
 * `list` gives every decision, by registration number and then by ORS ID.
 *
 * @typedef {{
 *   create: (decision: OverseasSiteMatchDecision) => Promise<CreateResult>
 *   change: (key: DecisionKey, change: DecisionChange) => Promise<ChangeResult>
 *   find: (key: DecisionKey) => Promise<OverseasSiteMatchDecision | null>
 *   remove: (key: DecisionKey) => Promise<{ removed: boolean }>
 *   list: () => Promise<OverseasSiteMatchDecision[]>
 * }} OverseasSiteMatchDecisionsRepository
 */

/** @typedef {(logger: TypedLogger) => OverseasSiteMatchDecisionsRepository} OverseasSiteMatchDecisionsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
