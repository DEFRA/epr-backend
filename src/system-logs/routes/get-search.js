import Boom from '@hapi/boom'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import {
  ORGANISATION_NUMBER_PATTERN,
  toOrganisationNumber
} from '#domain/organisations/numbers.js'
import { validatedResponse } from '#common/helpers/response-validation.js'

const systemLogSchema = Joi.object({
  createdAt: Joi.date().required(),
  createdBy: Joi.object().unknown().label('SystemLogActor').required(),
  event: Joi.object({
    category: Joi.string().required(),
    subCategory: Joi.string().required(),
    action: Joi.string().required()
  })
    .unknown()
    .label('SystemLogEvent')
    .required(),
  context: Joi.object().unknown().label('SystemLogContext').required()
}).label('SystemLog')

const systemLogsSearchResponseSchema = Joi.object({
  systemLogs: Joi.array().items(systemLogSchema).label('SystemLogs').required(),
  hasNext: Joi.boolean().required(),
  hasPrev: Joi.boolean().required(),
  nextCursor: Joi.string().optional(),
  prevCursor: Joi.string().optional()
}).label('SystemLogsSearchResponse')

/**
 * @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { OrganisationAdministrationRepository } from '#repositories/organisations/administration-port.js'
 * @import { SystemLogsRepository } from '../repository/port.js'
 *
 * @typedef {{
 *   organisationNumber?: string,
 *   userId?: string,
 *   subCategory?: string,
 *   limit?: number,
 *   cursor?: string,
 *   direction?: 'next' | 'prev'
 * }} SystemLogsSearchQuery
 */

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

const systemLogsSearchPath = '/v1/system-logs/search'

export const systemLogsGetSearch = {
  method: 'GET',
  path: systemLogsSearchPath,
  options: {
    auth: getAuthConfig([SCOPES.adminRead]),
    tags: ['api', 'admin'],
    validate: {
      query: Joi.object({
        organisationNumber: Joi.string()
          .trim()
          .pattern(ORGANISATION_NUMBER_PATTERN)
          .optional(),
        userId: Joi.string().trim().optional(),
        subCategory: Joi.string().optional(),
        limit: Joi.number().integer().min(1).optional(),
        cursor: Joi.string().hex().length(24).optional(),
        direction: Joi.string().valid('next', 'prev').optional()
      })
        .or('organisationNumber', 'userId', 'subCategory')
        .with('direction', 'cursor')
    },
    response: validatedResponse(systemLogsSearchResponseSchema)
  },
  /**
   * @param {HapiRequest<unknown> & {
   *   query: SystemLogsSearchQuery,
   *   organisationAdministrationRepository: OrganisationAdministrationRepository,
   *   systemLogsRepository: SystemLogsRepository
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const {
      organisationAdministrationRepository,
      systemLogsRepository,
      logger
    } = request
    const {
      organisationNumber,
      userId,
      subCategory,
      limit,
      cursor,
      direction
    } = request.query

    try {
      const effectiveLimit = Math.min(limit ?? DEFAULT_LIMIT, MAX_LIMIT)

      // Older logs record only the organisation's id; report logs only its number
      const organisation = organisationNumber
        ? await organisationAdministrationRepository.findByOrganisationNumber(
            toOrganisationNumber(organisationNumber)
          )
        : null
      if (organisationNumber && !organisation) {
        return h
          .response({ systemLogs: [], hasNext: false, hasPrev: false })
          .code(StatusCodes.OK)
      }

      const result = await systemLogsRepository.find({
        organisationId: organisation?.id,
        organisationNumber,
        userId,
        subCategory,
        limit: effectiveLimit,
        cursor,
        direction
      })

      const response = {
        systemLogs: result.systemLogs,
        hasNext: result.hasNext,
        hasPrev: result.hasPrev,
        ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
        ...(result.prevCursor ? { prevCursor: result.prevCursor } : {})
      }

      logger.info({
        message: `Listed ${result.systemLogs.length} system logs`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS
        }
      })

      return h.response(response).code(StatusCodes.OK)
    } catch (error) {
      if (error.isBoom) {
        throw error
      }

      logger.error({
        err: error,
        message: `Failure on ${systemLogsSearchPath}`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
        }
      })

      throw Boom.badImplementation(`Failure on ${systemLogsSearchPath}`)
    }
  }
}
