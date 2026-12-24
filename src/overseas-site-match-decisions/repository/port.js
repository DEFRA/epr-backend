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
 * One ORS ID the registration service is to change, on every copy that holds
 * it. A `null` `to` asks it for a new ORS ID.
 *
 * @typedef {{ from: string, to: string | null }} OrsIdPair
 */

/**
 * The request epr-backend sends the registration service for one
 * registration's changes. Sending the same request again, `requestId`
 * included, finds out what became of it.
 *
 * @typedef {{
 *   requestId: string
 *   pairs: OrsIdPair[]
 *   reason: string
 * }} CorrectionRequest
 */

/**
 * What the registration service did with one pair, and the years whose
 * copies it changed.
 *
 * @typedef {{
 *   from: string
 *   to: string
 *   outcome: string
 *   years: number[]
 * }} PairOutcome
 */

/**
 * A problem the registration service names. `orsIds` holds the ORS IDs, or
 * the references of in-year change requests, that it is about.
 *
 * @typedef {{
 *   code: string
 *   detail?: string
 *   orsIds?: string[]
 * }} RegistrationServiceProblem
 */

/**
 * An application whose sites the registration service changed.
 *
 * @typedef {{
 *   year: number
 *   applicationReference?: string
 *   accreditationNumber?: string
 * }} AffectedApplication
 */

/**
 * What the registration service says it did with a request. `released` holds
 * the ORS IDs it took from discarded sites to give out again, and `warnings`
 * the problems it found on sites the request did not touch.
 *
 * @typedef {{
 *   pairs: PairOutcome[]
 *   released: string[]
 *   warnings: RegistrationServiceProblem[]
 *   applications: AffectedApplication[]
 * }} CorrectionResult
 */

/**
 * The move of one copy from the ORS ID it had, as the change list read it, to
 * the ORS ID it is to have. A `null` `to` says the copy gives up a 2026 site's
 * ORS ID for a new one, and `picked` is the new one it was sent with.
 *
 * @typedef {{
 *   copy: CounterpartCopy
 *   from: string
 *   to: string | null
 *   picked?: string
 * }} OrsIdMove
 */

/**
 * The moves of a site's copies that one request sent, and who sent it and
 * when. A request moves the ORS ID of the site whose ORS ID its copies take,
 * or of the site whose ORS ID they give up.
 *
 * @typedef {{
 *   requestId: string
 *   moves: OrsIdMove[]
 *   appliedBy: DecisionMaker
 *   appliedAt: Date
 * }} ApplicationSent
 */

/**
 * What applying a registration's changes did to one site. `pending` means
 * the registration service has not answered. `applied` holds what it says it
 * did with the pairs that moved the site's copies, and `refused` the problems
 * it named.
 *
 * @typedef {(ApplicationSent & { status: 'pending' })
 *   | (ApplicationSent & { status: 'applied', pairs: PairOutcome[] })
 *   | (ApplicationSent & {
 *       status: 'refused'
 *       problems: RegistrationServiceProblem[]
 *     })} Application
 */

/**
 * What the collection holds about one 2026 site: a person's decision, what
 * applying its registration's changes did to it, or both. A site no person
 * decided has an application alone. `application` is that of the latest
 * request, and `earlierApplications` holds those of the requests before it,
 * oldest first, where there were any.
 *
 * @typedef {((OverseasSiteMatchDecision & { application?: Application })
 *   | (DecisionKey & { application: Application }))
 *   & { earlierApplications?: Application[] }} OverseasSiteRecord
 */

/**
 * `list` gives every site's record, by registration number and then by ORS
 * ID. `create` and `change` act on a person's decision, and keep the site's
 * application. A site with an application alone has no decision to change,
 * and a create gives it one. `remove` takes away a person's decision and
 * keeps the site's applications. `recordApplication` gives a site an
 * application in place of the one it had from the same request, and keeps one
 * from another request among its earlier ones. It makes a record for a site
 * that has none.
 *
 * @typedef {{
 *   create: (decision: OverseasSiteMatchDecision) => Promise<CreateResult>
 *   change: (key: DecisionKey, change: DecisionChange) => Promise<ChangeResult>
 *   find: (key: DecisionKey) => Promise<OverseasSiteRecord | null>
 *   remove: (key: DecisionKey) => Promise<{ removed: boolean }>
 *   list: () => Promise<OverseasSiteRecord[]>
 *   recordApplication: (
 *     key: DecisionKey,
 *     application: Application
 *   ) => Promise<OverseasSiteRecord>
 * }} OverseasSiteMatchDecisionsRepository
 */

/** @typedef {(logger: TypedLogger) => OverseasSiteMatchDecisionsRepository} OverseasSiteMatchDecisionsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
