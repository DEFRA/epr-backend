/** @import { Organisation } from '#organisation-read-model/domain/model.js' */
/** @import { OrganisationNumber } from '#domain/organisations/numbers.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */

/**
 * Every criterion that carries a value narrows the results, and an empty
 * string counts as absent.
 *
 * @typedef {{
 *   search?: string
 *   organisationNumber?: string
 *   registrationNumber?: string
 *   accreditationNumber?: string
 *   page: number
 *   pageSize: number
 * }} FindParams
 */

/**
 * @typedef {{
 *   items: Organisation[]
 *   page: number
 *   pageSize: number
 *   totalItems: number
 *   totalPages: number
 * }} OrganisationPage
 */

/**
 * Each read names the years it serves, so none falls back to every year by
 * leaving an argument out.
 *
 * In all years, an organisation has every registration it holds, each with
 * every year's accreditation and standing. In a year, it has only the
 * registrations approved at some point in that year, each with only that
 * year's accreditation and standing. Statuses are the latest, whatever the
 * year.
 *
 * @typedef {Object} OrganisationReadRepository
 * @property {(organisationNumber: OrganisationNumber) => Promise<Organisation | null>} findByOrganisationNumberInAllYears - The organisation with this number, in all years
 * @property {(organisationNumber: OrganisationNumber, year: Year) => Promise<Organisation | null>} findByOrganisationNumberInYear - The organisation with this number, in `year`
 * @property {(params: FindParams) => Promise<OrganisationPage>} find - Organisations matching every criterion, sorted by name, a page at a time
 * @property {() => Promise<Organisation[]>} findAllInAllYears - Every organisation the model serves, in all years
 * @property {(year: Year) => Promise<Organisation[]>} findAllInYear - Every organisation the model serves, in `year`
 */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
