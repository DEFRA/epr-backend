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
 * The ORS ID one copy is to have. A `null` new ORS ID asks the registration
 * service to give the copy a new one, which moves it off an ORS ID a 2026 site
 * takes back.
 *
 * @typedef {{ copy: SiteCopy, newOrsId: string | null }} OrsIdChange
 */

/**
 * What became of one site, as the registration service says.
 *
 * @typedef {{
 *   siteId: number
 *   previousOrsId: string | null
 *   orsId: string
 *   outcome: string
 * }} SiteOutcome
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
 * A change, with the ORS ID its copy had in the registration service before
 * the change was sent, as epr-backend read it.
 *
 * @typedef {OrsIdChange & { previousOrsId: string | null }} RecordedChange
 */

/**
 * The ORS ID a copy had in the registration service when epr-backend read it.
 *
 * @typedef {{ copy: SiteCopy, orsId: string }} OrsIdFound
 */

/**
 * A registration whose changes were sent to the registration service, who
 * sent them and when.
 *
 * @typedef {CorrectionKey & {
 *   changes: RecordedChange[]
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
 * Changes the registration service applied. `sites` is what it says became of
 * each site, which gives the ORS ID it chose for a `null` change and can name
 * sites the changes did not.
 *
 * @typedef {CorrectionSent & {
 *   status: 'corrected'
 *   sites: SiteOutcome[]
 * }} AnsweredCorrection
 */

/**
 * Changes whose outcome a person completed from a read of the registration
 * service, which found every change in place.
 *
 * @typedef {CorrectionSent & {
 *   status: 'confirmed'
 *   orsIdsFound: OrsIdFound[]
 *   confirmedBy: Corrector
 *   confirmedAt: Date
 * }} ConfirmedCorrection
 */

/**
 * The record of one registration's changes. A registration's changes are sent
 * once, unless the registration service is known to have applied none of
 * them, when the record goes.
 *
 * @typedef {PendingCorrection | AnsweredCorrection | ConfirmedCorrection} OrsIdCorrection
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
 *   complete: (correction: AnsweredCorrection | ConfirmedCorrection) => Promise<void>
 *   remove: (key: CorrectionKey) => Promise<void>
 *   find: (key: CorrectionKey) => Promise<OrsIdCorrection | null>
 *   list: () => Promise<OrsIdCorrection[]>
 * }} OrsIdCorrectionsRepository
 */

/** @typedef {(logger: TypedLogger) => OrsIdCorrectionsRepository} OrsIdCorrectionsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
