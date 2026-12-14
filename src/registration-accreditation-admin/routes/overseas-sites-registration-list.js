import Boom from '@hapi/boom'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'
import { logResponseViolation } from '#common/helpers/log-response-violation.js'
import { registrationOverseasSitesResponseSchema } from './overseas-sites-response.schema.js'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { STRATEGY_NAME as BASIC_AUTH } from '#plugins/auth/basic-auth-plugin.js'
import { resolveOverseasSiteDetails } from '../resolve-overseas-site-details.js'
import { bearerOrBasicAuth } from '#openapi/index.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OverseasSitesRepository } from '#overseas-sites/index.js' */
/** @import { OverseasSiteDetail } from '../resolve-overseas-site-details.js' */
/** @import { OrganisationAdministrationRepository } from '#repositories/organisations/administration-port.js' */

export const registrationOverseasSitesPath =
  '/v1/organisations/{organisationId}/registrations/{registrationId}/overseas-sites'

const objectId = () =>
  Joi.string()
    .pattern(/^[a-f0-9]{24}$/)
    .required()

/**
 * This resource serves where a site is, not whether it is approved. Approval
 * dates are served by the accreditation-keyed route.
 *
 * @param {Record<string, OverseasSiteDetail>} sites
 * @returns {Record<string, Omit<OverseasSiteDetail, 'validFrom'>>}
 */
const withoutApprovalDate = (sites) =>
  Object.fromEntries(
    Object.entries(sites).map(
      ([orsId, { name, country, address, coordinates }]) => [
        orsId,
        { name, country, address, coordinates }
      ]
    )
  )

export const registrationOverseasSitesList = {
  method: 'GET',
  path: registrationOverseasSitesPath,
  options: {
    auth: {
      strategies: ['access-token', BASIC_AUTH],
      scope: [SCOPES.organisationRead, SCOPES.adminRead]
    },
    tags: ['api'],
    plugins: { 'hapi-swagger': { security: bearerOrBasicAuth } },
    response: {
      status: { [StatusCodes.OK]: registrationOverseasSitesResponseSchema },
      failAction: logResponseViolation
    },
    validate: {
      params: Joi.object({
        organisationId: objectId(),
        registrationId: objectId()
      })
    }
  },
  /**
   * @param {HapiRequest & {
   *   organisationAdministrationRepository: OrganisationAdministrationRepository,
   *   overseasSitesRepository: OverseasSitesRepository,
   *   params: { organisationId: string, registrationId: string }
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const {
      organisationAdministrationRepository,
      overseasSitesRepository,
      params,
      logger
    } = request
    const { organisationId, registrationId } = params

    try {
      const registration =
        await organisationAdministrationRepository.findRegistrationById(
          organisationId,
          registrationId
        )

      const sites = withoutApprovalDate(
        await resolveOverseasSiteDetails(
          overseasSitesRepository,
          registration.overseasSites
        )
      )

      logger.info({
        message: `Overseas sites listed for registration: ${registrationId}, count=${Object.keys(sites).length}`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
          reference: registrationId
        }
      })

      return h.response(sites).code(StatusCodes.OK)
    } catch (error) {
      if (error.isBoom) {
        throw error
      }

      logger.error({
        err: error,
        message: `Failure on ${registrationOverseasSitesPath}`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
        },
        http: {
          response: {
            status_code: StatusCodes.INTERNAL_SERVER_ERROR
          }
        }
      })

      throw Boom.badImplementation(
        `Failure on ${registrationOverseasSitesPath}`
      )
    }
  }
}
