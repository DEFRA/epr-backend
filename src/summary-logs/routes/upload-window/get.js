import Boom from '@hapi/boom'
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
import { isUploadedRegisteredOnly } from '#summary-logs/domain/numbers.js'
import { checkSummaryLogUploadEligibility } from '#summary-logs/domain/upload-eligibility.js'
import { summaryLogUploadWindow } from '#summary-logs/domain/upload-window.js'
import { findOrganisationAndRegistrationReadModels } from '#routes/organisations/natural-keys.js'
import {
  refuseInvalidRequest,
  toResource,
  windowResponseSchema
} from './resource.js'

/**
 * @import { RouteOptionsValidate } from '@hapi/hapi'
 * @import { HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { SummaryLogKeyedRequest } from '../at-summary-log-keys.js'
 */

/**
 * The window of the upload address it sits beside. Mounted, like creating an
 * upload, by `atSummaryLogKeys`, so it is found exactly where an upload can
 * start.
 */
export const summaryLogUploadWindowGet = {
  method: 'GET',
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    ext: {
      onPreAuth: { method: negotiateJsonApi },
      onPreResponse: { method: respondWithJsonApiErrors }
    },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi({ query: noQuerySchema }, refuseInvalidRequest),
    response: { status: { [StatusCodes.OK]: windowResponseSchema } }
  },
  /**
   * @param {SummaryLogKeyedRequest & { params: { year: Year } }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { params } = request
    const { registration } =
      await findOrganisationAndRegistrationReadModels(request)
    const eligibility = checkSummaryLogUploadEligibility({
      registration,
      year: params.year,
      latestOpenYear: latestOpenYear()
    })
    if (!eligibility.eligible) {
      throw Boom.notFound(eligibility.reason)
    }
    const registeredOnly = isUploadedRegisteredOnly(params)
    const resource = toResource(
      { ...params, accredited: !registeredOnly },
      summaryLogUploadWindow(params.year, registeredOnly, new Date())
    )
    return jsonApiResponse(
      h,
      { data: resource, links: { self: resource.links.self } },
      StatusCodes.OK
    )
  }
}
