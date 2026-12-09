import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import {
  jsonApiResponse,
  negotiateJsonApi,
  respondWithJsonApiErrors
} from '#common/helpers/json-api.js'
import { yearSchema } from '#common/validation/year-schema.js'
import {
  accreditationPath,
  findOrganisationAndRegistrationReadModels,
  registrationParams,
  registrationPath
} from '#routes/organisations/natural-keys.js'
import { incompleteLoadsStatusOf } from '../application/status.js'
import {
  checkResponseSchema,
  refuseInvalidPath,
  toResource
} from './resource.js'

/**
 * @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { RegistrationParams } from '#routes/organisations/natural-keys.js'
 */

/**
 * The check at a stream's address, of the accreditation held in {year} on an
 * `accredited` route, or of the registered-only stream otherwise.
 *
 * @param {string} path
 * @param {{ accredited: boolean }} options
 */
const checkAt = (path, { accredited }) => ({
  method: 'GET',
  path,
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    ext: {
      onPreAuth: { method: negotiateJsonApi },
      onPreResponse: { method: respondWithJsonApiErrors }
    },
    validate: {
      params: Joi.object({
        ...registrationParams,
        year: yearSchema().required()
      }),
      failAction: refuseInvalidPath
    },
    response: { status: { [StatusCodes.OK]: checkResponseSchema } }
  },
  /**
   * @param {HapiRequest & { params: RegistrationParams & { year: Year } }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { registration } =
      await findOrganisationAndRegistrationReadModels(request)
    const key = { ...request.params, accredited }
    const resource = toResource(
      key,
      await incompleteLoadsStatusOf(request, { ...key, registration })
    )
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
})

export const incompleteLoadsChecks = [
  checkAt(`${registrationPath}/incomplete-loads/{year}`, { accredited: false }),
  checkAt(`${accreditationPath}/incomplete-loads`, { accredited: true })
]
