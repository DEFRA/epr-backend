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
 * The ORS ID changes the registration service has applied to one
 * registration, who applied them and when.
 *
 * @typedef {CorrectionKey & {
 *   changes: OrsIdChange[]
 *   correctedBy: Corrector
 *   correctedAt: Date
 * }} OrsIdCorrection
 */

/**
 * What became of a create. A registration is corrected once.
 *
 * @typedef {{ outcome: 'created' | 'correction-exists' }} CreateResult
 */

/**
 * `list` gives every correction, by registration number.
 *
 * @typedef {{
 *   create: (correction: OrsIdCorrection) => Promise<CreateResult>
 *   find: (key: CorrectionKey) => Promise<OrsIdCorrection | null>
 *   list: () => Promise<OrsIdCorrection[]>
 * }} OrsIdCorrectionsRepository
 */

/** @typedef {(logger: TypedLogger) => OrsIdCorrectionsRepository} OrsIdCorrectionsRepositoryFactory */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
