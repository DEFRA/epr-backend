import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'

/**
 * @import { ValidationError } from 'joi'
 * @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js'
 */

const MAX_LOGGED_VIOLATIONS = 5

/**
 * Summarises a Joi validation error as `path:ruleType` pairs, never the
 * offending values.
 *
 * @param {ValidationError} err
 * @returns {string}
 */
export const summariseViolations = (err) =>
  err.details
    .slice(0, MAX_LOGGED_VIOLATIONS)
    .map((detail) => `${detail.path.join('.')}:${detail.type}`)
    .join(' ')

/**
 * Response-validation failAction that logs a violation and serves the
 * response unchanged.
 *
 * @param {HapiRequest} request
 * @param {HapiResponseToolkit} h
 * @param {ValidationError} err
 */
export const logResponseViolation = (request, h, err) => {
  request.logger.warn({
    message: `Response schema violation on ${request.method.toUpperCase()} ${request.route.path}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.RESPONSE_SCHEMA_VIOLATION,
      reason: summariseViolations(err)
    }
  })

  return h.continue
}
