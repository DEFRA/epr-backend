import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiResponse,
  noQuerySchema,
  validatedByJoi
} from '#common/helpers/json-api.js'
import {
  askRegistrationService,
  assertIsCorrection,
  assertRegistrationServiceConfigured,
  movesOf,
  refuseInvalidWrite,
  registrationKeyOf,
  requestOf
} from './ors-id-changes.js'
import {
  correctionDocumentSchema,
  previewResponseSchema
} from './ors-id-changes.schema.js'
import {
  recordsOfRegistration,
  withNewOrsIdsPicked
} from './pick-new-ors-ids.js'
import { PREVIEW_TYPE, previewsPath } from './resource.js'
import { decisionMakerOf } from './write.js'

/** @import { RouteOptionsValidate } from '@hapi/hapi' */
/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OrganisationReadRepository } from '#organisation-read-model/index.js' */
/** @import { OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */
/** @import { CorrectionDocument } from './ors-id-changes.js' */

/**
 * The route that asks the registration service what correcting one
 * registration's ORS IDs would change, with a dry run of the request applying
 * them would send. It changes nothing and keeps nothing, so it answers 200
 * with a preview that has no address.
 *
 * @param {{ regAccredApi: RegAccredApiConfig }} options - the registration service's settings
 */
export const orsIdCorrectionPreviewPost = ({ regAccredApi }) => ({
  method: 'POST',
  path: previewsPath,
  options: {
    auth: getAuthConfig([SCOPES.adminOverseasSiteMatchDecisions]),
    tags: ['api', 'admin'],
    payload: { allow: JSON_API_MEDIA_TYPE },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi(
      {
        query: noQuerySchema,
        payload: correctionDocumentSchema,
        options: { abortEarly: false }
      },
      refuseInvalidWrite(PREVIEW_TYPE)
    ),
    response: { status: { 200: previewResponseSchema } }
  },
  /**
   * @param {HapiRequest<CorrectionDocument> & {
   *   overseasSiteMatchDecisionsRepository: OverseasSiteMatchDecisionsRepository
   *   organisationReadRepository: OrganisationReadRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const {
      overseasSiteMatchDecisionsRepository,
      organisationReadRepository,
      payload,
      auth,
      logger
    } = request
    const { data } = payload
    assertIsCorrection(data, PREVIEW_TYPE)
    const key = registrationKeyOf(data.attributes)
    const appliedBy = decisionMakerOf(auth.credentials)
    assertRegistrationServiceConfigured(regAccredApi)

    const asked = movesOf(data.attributes.changes)
    const moves = await withNewOrsIdsPicked(
      asked,
      {
        registration: key,
        records: await recordsOfRegistration(
          overseasSiteMatchDecisionsRepository,
          key
        ),
        appliedBy
      },
      { organisations: organisationReadRepository, regAccredApi, logger }
    )
    const result = await askRegistrationService(
      regAccredApi,
      {
        registrationNumber: key.registrationNumber,
        request: requestOf(moves),
        appliedBy
      },
      { dryRun: true, logger }
    )

    return jsonApiResponse(
      h,
      {
        data: {
          type: PREVIEW_TYPE,
          id: `${key.organisationNumber}/${key.registrationNumber}`,
          attributes: { ...key, result }
        }
      },
      StatusCodes.OK
    )
  }
})
