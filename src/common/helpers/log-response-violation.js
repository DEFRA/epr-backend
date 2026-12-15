import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'

/**
 * @import { Lifecycle, RouteOptionsResponse } from '@hapi/hapi'
 * @import { ObjectSchema, ValidationError } from 'joi'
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
 * @type {Lifecycle.FailAction}
 */
export const logResponseViolation = (request, h, err) => {
  // error, not warn, so the backend alert fires
  request.logger.error({
    message: `Response schema violation on ${request.method.toUpperCase()} ${request.route.path}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.RESPONSE_SCHEMA_VIOLATION,
      // Response validation always fails with a Joi error
      reason: summariseViolations(/** @type {ValidationError} */ (err))
    }
  })

  return h.continue
}

/**
 * Response options that document `schema` for `status` and log, rather than
 * fail, a response that breaks it.
 *
 * @param {ObjectSchema} schema
 * @param {number} [status]
 * @returns {RouteOptionsResponse}
 */
export const loggedResponse = (schema, status = StatusCodes.OK) => ({
  status: { [status]: schema },
  options: { abortEarly: false },
  failAction: logResponseViolation
})
