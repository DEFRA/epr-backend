import Boom from '@hapi/boom'
import Joi from 'joi'

/** @import { HapiResponseToolkit } from '#common/hapi-types.js' */

export const JSON_API_MEDIA_TYPE = 'application/vnd.api+json'

/**
 * A JSON:API error object. `code` is the same for every error of its kind.
 *
 * @typedef {{
 *   status: string
 *   code: string
 *   title: string
 *   detail?: string
 *   source?: { pointer: string } | { parameter: string }
 * }} JsonApiError
 */

/** The document every failure of these routes answers with. */
export const jsonApiErrorsSchema = Joi.object({
  errors: Joi.array()
    .min(1)
    .items(
      Joi.object({
        status: Joi.string()
          .pattern(/^\d{3}$/)
          .required(),
        code: Joi.string().required(),
        title: Joi.string().required(),
        detail: Joi.string(),
        source: Joi.alternatives(
          Joi.object({ pointer: Joi.string().required() }),
          Joi.object({ parameter: Joi.string().required() })
        )
      })
    )
    .required()
})

/**
 * A failed request, carrying the JSON:API errors that describe it.
 *
 * @param {number} statusCode
 * @param {Omit<JsonApiError, 'status'>[]} errors
 */
export const jsonApiFailure = (statusCode, errors) =>
  new Boom.Boom(errors.map(({ title }) => title).join('; '), {
    statusCode,
    data: {
      errors: errors.map((error) => ({ status: String(statusCode), ...error }))
    }
  })

/**
 * The errors a failure describes, or one built from its status, whose code is
 * the status's reason phrase, such as `not-found`. Boom gives a server error
 * a message that says nothing of its cause.
 *
 * @param {Boom.Boom} failure
 * @returns {JsonApiError[]}
 */
const errorsOf = (failure) => {
  const { statusCode, payload } = failure.output
  return (
    failure.data?.errors ?? [
      {
        status: String(statusCode),
        code: payload.error.toLowerCase().replaceAll(' ', '-'),
        title: payload.message
      }
    ]
  )
}

/**
 * @param {HapiResponseToolkit} h
 * @param {unknown} document
 * @param {number} statusCode
 */
export const jsonApiResponse = (h, document, statusCode) =>
  h.response(document).code(statusCode).type(JSON_API_MEDIA_TYPE)

/**
 * The failure as a JSON:API error document, keeping its status and headers,
 * such as the challenge on a 401.
 *
 * @param {HapiResponseToolkit} h
 * @param {Boom.Boom} failure
 */
const asJsonApiErrors = (h, failure) => {
  const errorResponse = jsonApiResponse(
    h,
    { errors: errorsOf(failure) },
    failure.output.statusCode
  )
  for (const [name, value] of Object.entries(failure.output.headers)) {
    errorResponse.header(name, String(value))
  }
  return errorResponse.takeover()
}

/**
 * Turns each failure of a route into a JSON:API error document.
 *
 * @param {import('#common/hapi-types.js').HapiRequest} request
 * @param {HapiResponseToolkit} h
 */
export const respondWithJsonApiErrors = (request, h) => {
  const { response } = request
  return Boom.isBoom(response) ? asJsonApiErrors(h, response) : h.continue
}
