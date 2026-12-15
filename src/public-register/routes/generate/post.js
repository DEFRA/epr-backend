import { StatusCodes } from 'http-status-codes'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { generatePublicRegister } from '#public-register/application/generate-public-register.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import Boom from '@hapi/boom'
import Joi from 'joi'
import { openYearSchema } from '#common/validation/year-schema.js'
import { auditPublicRegisterGenerate } from '#public-register/auditing.js'
import { loggedResponse } from '#common/helpers/log-response-violation.js'

const generatePublicRegisterResponseSchema = Joi.object({
  status: Joi.string()
    .valid('generated')
    .label('PublicRegisterGenerationStatus')
    .required(),
  downloadUrl: Joi.string().required(),
  generatedAt: Joi.string().isoDate().required(),
  expiresAt: Joi.string().required()
}).label('GeneratePublicRegisterResponse')

/**
 * @typedef {import('#organisation-read-model/index.js').OrganisationReadRepository} OrganisationReadRepository
 * @typedef {import('#public-register/repository/port.js').PublicRegisterRepository} PublicRegisterRepository
 * @typedef {import('#system-logs/index.js').SystemLogsRepository} SystemLogsRepository
 * @typedef {import('#reports/repository/port.js').ReportsRepository} ReportsRepository
 */
/** @import { Year } from '#common/helpers/dates/year.js' */

export const publicRegisterGeneratePath = '/v1/public-register/{year}/generate'

export const generateLatestPublicRegister = {
  method: 'POST',
  path: publicRegisterGeneratePath,
  options: {
    auth: {
      scope: [SCOPES.adminRead]
    },
    tags: ['api', 'admin'],
    validate: {
      params: Joi.object({ year: openYearSchema().required() })
    },
    response: loggedResponse(
      generatePublicRegisterResponseSchema,
      StatusCodes.CREATED
    )
  },
  /**
   * @param {import('#common/hapi-types.js').HapiRequest & {organisationReadRepository: OrganisationReadRepository, publicRegisterRepository: PublicRegisterRepository, systemLogsRepository: SystemLogsRepository, reportsRepository: ReportsRepository, params: { year: Year }}} request
   * @param {Object} h - Hapi response toolkit
   */
  handler: async (request, h) => {
    const {
      organisationReadRepository,
      publicRegisterRepository,
      reportsRepository,
      logger,
      params: { year }
    } = request
    try {
      const result = await generatePublicRegister(
        organisationReadRepository,
        publicRegisterRepository,
        reportsRepository,
        year
      )

      const generatedTime = new Date().toISOString()
      await auditPublicRegisterGenerate(request, {
        year,
        url: result.url,
        expiresAt: result.expiresAt,
        generatedAt: generatedTime
      })

      logger.info({
        message: 'Public register generated successfully',
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS
        }
      })

      return h
        .response({
          status: 'generated',
          downloadUrl: result.url,
          generatedAt: generatedTime,
          expiresAt: result.expiresAt
        })
        .code(StatusCodes.CREATED)
    } catch (error) {
      logger.error({
        err: error,
        message: `Failure on ${publicRegisterGeneratePath}`,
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

      throw Boom.badImplementation(`Failure on ${publicRegisterGeneratePath}`)
    }
  }
}
