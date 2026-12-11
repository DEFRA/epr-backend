import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import {
  jsonApiResponse,
  negotiateJsonApi,
  noQuerySchema,
  respondWithJsonApiErrors,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { yearSchema } from '#common/validation/year-schema.js'
import {
  findOrganisationAndRegistrationReadModels,
  registrationParams
} from '#routes/organisations/natural-keys.js'
import { incompleteLoadsStatusOf } from '../application/status.js'
import {
  checkPath,
  checkResponseSchema,
  refuseInvalidRequest,
  toResource
} from './resource.js'

/**
 * @import { RouteOptionsValidate } from '@hapi/hapi'
 * @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { RegistrationParams } from '#routes/organisations/natural-keys.js'
 * @import { SummaryLogRowStatesRepository } from '#waste-records/repository/port.js'
 */

/** @param {boolean} accredited */
const checkAt = (accredited) => ({
  method: 'GET',
  path: checkPath(accredited),
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    ext: {
      onPreAuth: { method: negotiateJsonApi },
      onPreResponse: { method: respondWithJsonApiErrors }
    },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      {
        params: Joi.object({
          ...registrationParams,
          year: yearSchema().required()
        }),
        query: noQuerySchema
      },
      refuseInvalidRequest
    ),
    response: { status: { [StatusCodes.OK]: checkResponseSchema } }
  },
  /**
   * @param {HapiRequest & {
   *   params: RegistrationParams & { year: Year },
   *   summaryLogRowStatesRepository: SummaryLogRowStatesRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { registration } =
      await findOrganisationAndRegistrationReadModels(request)
    const key = { ...request.params, accredited }
    const { status } = await incompleteLoadsStatusOf(request, {
      ...key,
      registration
    })
    const resource = toResource(key, status)
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
})

export const incompleteLoadsChecks = [checkAt(false), checkAt(true)]
