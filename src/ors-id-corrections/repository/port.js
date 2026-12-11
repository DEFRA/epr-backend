/** @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js' */
/** @import { TypedLogger } from '#common/hapi-types.js' */

/**
 * One copy of a registration service site, on one application. The
 * registration service names an application by its year and, once it is
 * submitted, its reference. A `siteId` is unique only within one application.
 *
 * @typedef {{
 *   year: number
 *   applicationReference?: string
 *   siteId: number
 * }} SiteCopy
 */

/**
 * The ORS ID one copy has, as the change list read it, and the ORS ID it is to
 * have. A `null` new ORS ID asks the registration service to give the copy a
 * new one, which moves it off an ORS ID a 2026 site takes back.
 *
 * @typedef {{
 *   copy: SiteCopy
 *   currentOrsId: string
 *   newOrsId: string | null
 * }} OrsIdChange
 */

/** @typedef {{ id: string, email: string, name?: string }} Corrector */

/**
 * A registration, named by its organisation and its registration number.
 *
 * @typedef {{
 *   organisationNumber: OrganisationNumber
 *   registrationNumber: RegistrationNumber
 * }} CorrectionKey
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
 * A registration whose changes were sent to the registration service, the
 * request they were sent in, who sent them and when.
 *
 * @typedef {CorrectionKey & {
 *   changes: OrsIdChange[]
 *   request: CorrectionRequest
 *   correctedBy: Corrector
 *   correctedAt: Date
 * }} CorrectionSent
 */

/**
 * Changes sent whose outcome is not known, because the registration service
 * has not answered.
 *
 * @typedef {CorrectionSent & { status: 'pending' }} PendingCorrection
 */

/**
 * Changes the registration service applied, and what it says it did.
 *
 * @typedef {CorrectionSent & {
 *   status: 'corrected'
 *   result: CorrectionResult
 * }} AnsweredCorrection
 */

/**
 * The record of one registration's changes. They are sent in one request,
 * which is sent again until its outcome is known. The record goes only when
 * the registration service refuses the request the first time it is sent.
 *
 * @typedef {PendingCorrection | AnsweredCorrection} OrsIdCorrection
 */

/**
 * What became of a create. A registration has one record.
 *
 * @typedef {{ outcome: 'created' | 'correction-exists' }} CreateResult
 */

/**
 * `list` gives every correction, by registration number. `complete` replaces
 * a registration's pending correction with its outcome, and `remove` takes a
 * pending correction away. Neither touches a correction that has its outcome.
 *
 * @typedef {{
 *   create: (correction: PendingCorrection) => Promise<CreateResult>
 *   complete: (correction: AnsweredCorrection) => Promise<void>
 *   remove: (key: CorrectionKey) => Promise<void>
 *   find: (key: CorrectionKey) => Promise<OrsIdCorrection | null>
 *   list: () => Promise<OrsIdCorrection[]>
 * }} OrsIdCorrectionsRepository
 */

/** @typedef {(logger: TypedLogger) => OrsIdCorrectionsRepository} OrsIdCorrectionsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
