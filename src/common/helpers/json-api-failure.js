import Boom from '@hapi/boom'

/**
 * A JSON:API error object. `code` is the same for every error of its kind.
 *
 * @typedef {{
 *   status: string
 *   code: string
 *   title: string
 *   detail?: string
 *   source?: { pointer: string } | { parameter: string }
 *   meta?: Record<string, unknown>
 * }} JsonApiError
 */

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
