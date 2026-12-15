import Boom from '@hapi/boom'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { latestOpenYear } from '#common/helpers/dates/latest-open-year.js'
import {
  jsonApiResponse,
  negotiateJsonApi,
  noQuerySchema,
  respondWithJsonApiErrors,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { yearSchema } from '#common/validation/year-schema.js'
import { isRegistrationActiveInYear } from '#domain/organisations/registration-utils.js'
import { summaryLogUploadWindow } from '#summary-logs/domain/upload-window.js'
import {
  accreditationForYear,
  HELD_ACCREDITATION_STATUSES
} from '#organisation-read-model/index.js'
import {
  findOrganisationAndRegistrationReadModels,
  registrationParams
} from '#routes/organisations/natural-keys.js'
import {
  refuseInvalidRequest,
  toResource,
  windowPath,
  windowResponseSchema
} from './resource.js'

/**
 * @import { RouteOptionsValidate } from '@hapi/hapi'
 * @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { Registration } from '#organisation-read-model/index.js'
 * @import { RegistrationParams } from '#routes/organisations/natural-keys.js'
 */

/**
 * Whether the registration may upload at this address in `year`: an
 * accreditation approved or suspended for an accredited upload, an approved
 * registration for a registered-only one.
 *
 * @param {Registration} registration
 * @param {Year} year
 * @param {boolean} accredited
 */
const uploadsAt = (registration, year, accredited) => {
  if (!accredited) {
    return isRegistrationActiveInYear(registration, year)
  }
  const status = accreditationForYear(registration, year)?.status.current
  return status !== undefined && HELD_ACCREDITATION_STATUSES.has(status)
}

/** @param {boolean} accredited */
const windowAt = (accredited) => ({
  method: 'GET',
  path: windowPath(accredited),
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
    response: { status: { [StatusCodes.OK]: windowResponseSchema } }
  },
  /**
   * @param {HapiRequest & { params: RegistrationParams & { year: Year } }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { registration } =
      await findOrganisationAndRegistrationReadModels(request)
    const { year } = request.params
    if (year > latestOpenYear()) {
      throw Boom.notFound(`${year} has not started yet`)
    }
    if (!uploadsAt(registration, year, accredited)) {
      throw Boom.notFound(
        'No summary log upload window for this registration and year'
      )
    }
    const key = { ...request.params, accredited }
    const resource = toResource(
      key,
      summaryLogUploadWindow(year, !accredited, new Date())
    )
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
})

export const summaryLogUploadWindows = [windowAt(false), windowAt(true)]
