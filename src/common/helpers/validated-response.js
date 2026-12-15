import { StatusCodes } from 'http-status-codes'

import { LOGGING_EVENT_ACTIONS } from '#common/enums/event.js'
import { internal } from '#common/helpers/logging/cdp-boom.js'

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
 * Response-validation failAction that fails the request with a 500 whose log
 * names the broken rules.
 *
 * @type {Lifecycle.FailAction}
 */
export const failOnResponseViolation = (request, _h, err) => {
  throw internal(
    `Response schema violation on ${request.method.toUpperCase()} ${request.route.path}`,
    LOGGING_EVENT_ACTIONS.RESPONSE_SCHEMA_VIOLATION,
    {
      event: {
        action: LOGGING_EVENT_ACTIONS.RESPONSE_SCHEMA_VIOLATION,
        // Response validation always fails with a Joi error
        reason: summariseViolations(/** @type {ValidationError} */ (err))
      }
    }
  )
}

/**
 * Response options that validate the response against `schema` for `status`
 * and fail the request with a 500 if it breaks it.
 *
 * @param {ObjectSchema} schema
 * @param {number} [status]
 * @returns {RouteOptionsResponse}
 */
export const validatedResponse = (schema, status = StatusCodes.OK) => ({
  status: { [status]: schema },
  options: { abortEarly: false },
  failAction: failOnResponseViolation
})
