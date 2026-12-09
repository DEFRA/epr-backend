import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { jsonApiResponse } from '#common/helpers/json-api.js'
import { yearSchema } from '#common/validation/year-schema.js'
import { accreditationForYear } from '#organisation-read-model/index.js'
import { atKeys } from '#routes/organisations/at-natural-keys.js'
import {
  accreditationPath,
  findOrganisationAndRegistrationReadModels,
  registrationParams,
  registrationPath
} from '#routes/organisations/natural-keys.js'
import { hasIncompleteLoads } from '../application/incomplete-rows.js'
import {
  checkResponseSchema,
  noAccreditation,
  refuseInvalidPath,
  toResource
} from './resource.js'

/**
 * @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { NaturalKeyRoute } from '#routes/organisations/at-natural-keys.js'
 * @import { RegistrationParams } from '#routes/organisations/natural-keys.js'
 * @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
 *
 * @typedef {HapiRequest & {
 *   params: RegistrationParams & { year: Year },
 *   app: { ledgerId: WasteBalanceLedgerId },
 *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
 * }} StreamRequest
 */

const yearParams = { ...registrationParams, year: yearSchema().required() }

/**
 * Wraps a route at a stream's path, reading the stream's ledger id into
 * `request.app`: the accreditation held in {year} on an `accredited` route,
 * or none on a registered-only one.
 *
 * @param {NaturalKeyRoute} route
 * @param {string} path
 * @param {{ accredited: boolean }} options
 */
const atStreamKeys = (route, path, { accredited }) =>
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
      }
    }
    Object.assign(request.app, records)
    return /** @type {StreamRequest} */ (/** @type {unknown} */ (request))
  })

const checkGet = {
  method: 'GET',
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    validate: { failAction: refuseInvalidPath },
    response: { status: { [StatusCodes.OK]: checkResponseSchema } }
  },
  /**
   * @param {StreamRequest} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { ledgerId } = request.app
    const resource = toResource(
      ledgerId,
      await hasIncompleteLoads(request, ledgerId)
    )
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
}

export const incompleteLoadsChecks = [
  atStreamKeys(checkGet, `${registrationPath}/incomplete-loads/{year}`, {
    accredited: false
  }),
  atStreamKeys(checkGet, `${accreditationPath}/incomplete-loads`, {
    accredited: true
  })
]
