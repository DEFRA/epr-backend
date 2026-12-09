import { yearSchema } from '#common/validation/year-schema.js'
import { accreditationForYear } from '#organisation-read-model/index.js'
import { atKeys } from '#routes/organisations/at-natural-keys.js'
import {
  findOrganisationAndRegistrationReadModels,
  registrationParams
} from '#routes/organisations/natural-keys.js'
import { noAccreditation } from './resource.js'

/**
 * @import { HapiRequest } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { Registration } from '#organisation-read-model/index.js'
 * @import { NaturalKeyRoute } from '#routes/organisations/at-natural-keys.js'
 * @import { RegistrationParams } from '#routes/organisations/natural-keys.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { WasteBalanceLedgerRepository } from '#waste-balances/repository/ledger-port.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
 *
 * @typedef {HapiRequest & {
 *   params: RegistrationParams & { year: Year },
 *   app: { ledgerId: WasteBalanceLedgerId, registration: Registration },
 *   ledgerRepository: WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
 * }} StreamRequest
 */

const yearParams = { ...registrationParams, year: yearSchema().required() }

/**
 * Wraps a route at a stream's path, reading the stream's ledger id and its
 * registration into `request.app`: the accreditation held in {year} on an
 * `accredited` route, or none on a registered-only one.
 *
 * @param {NaturalKeyRoute} route
 * @param {string} path
 * @param {{ accredited: boolean }} options
 */
export const atStreamKeys = (route, path, { accredited }) =>
  atKeys(route, path, yearParams, async (request) => {
    const { registration } =
      await findOrganisationAndRegistrationReadModels(request)
    const { organisationNumber, registrationNumber } = request.params
    const year = /** @type {Year} */ (request.params.year)

    const accreditation = accredited
      ? accreditationForYear(registration, year)
      : null
    if (accreditation === undefined) {
      throw noAccreditation()
    }

    /** @type {StreamRequest['app']} */
    const records = {
      ledgerId: {
        organisationNumber,
        registrationNumber,
        accreditationNumber: accreditation?.accreditationNumber ?? null,
        year
      },
      registration
    }
    Object.assign(request.app, records)
    return /** @type {StreamRequest} */ (/** @type {unknown} */ (request))
  })
