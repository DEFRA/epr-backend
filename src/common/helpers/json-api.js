import Boom from '@hapi/boom'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

/** @import { Request, ResponseToolkit } from '@hapi/hapi' */
/** @import { ObjectSchema, ValidationError, ValidationOptions } from 'joi' */
/** @import { HapiResponseToolkit } from '#common/hapi-types.js' */

export const JSON_API_MEDIA_TYPE = 'application/vnd.api+json'

/**
 * The media type parameter JSON:API lets a client send. It also allows `ext`,
 * but this server supports no extension.
 */
const SUPPORTED_PARAMETER = 'profile'

/**
 * Splits a header at each delimiter outside a quoted string.
 *
 * @param {string} header
 * @param {string} delimiter
 */
const splitOutsideQuotes = (header, delimiter) => {
  const parts = ['']
  let quoted = false
  for (const character of header) {
    if (character === '"') {
      quoted = !quoted
    }
    if (character === delimiter && !quoted) {
      parts.push('')
    } else {
      parts[parts.length - 1] += character
    }
  }
  return parts
}

/**
 * A media type with the names of its parameters and their values.
 *
 * @param {string} mediaType
 */
const parseMediaType = (mediaType) => {
  const [type, ...parameters] = splitOutsideQuotes(mediaType, ';')
  return {
    type: type.trim().toLowerCase(),
    parameters: parameters.map((parameter) => {
      const [name, value = ''] = parameter.split('=')
      return { name: name.trim().toLowerCase(), value: value.trim() }
    })
  }
}

/**
 * A media range in `Accept`. Its `q` and what follows it weigh the range
 * rather than qualify the type, so they are not among its parameters.
 *
 * @param {string} range
 */
const parseMediaRange = (range) => {
  const { type, parameters } = parseMediaType(range)
  const weightAt = parameters.findIndex(({ name }) => name === 'q')
  return {
    type,
    parameters: weightAt === -1 ? parameters : parameters.slice(0, weightAt),
    acceptable: weightAt === -1 || Number(parameters[weightAt].value) > 0
  }
}

/** @param {{ parameters: { name: string }[] }} mediaType */
const isPlainJsonApi = ({ parameters }) =>
  parameters.every(({ name }) => name === SUPPORTED_PARAMETER)

const RANGES_THAT_COVER_JSON_API = new Set(['application/*', '*/*'])

/**
 * Whether a response in JSON:API's media type is acceptable. Where `Accept`
 * names JSON:API's media type, those ranges decide, and JSON:API makes one
 * acceptable only where it carries no parameter but `profile`. Otherwise a
 * wildcard that covers it must.
 *
 * @param {string | undefined} accept
 */
export const acceptsJsonApi = (accept) => {
  if (accept === undefined) {
    return true
  }
  const ranges = splitOutsideQuotes(accept, ',').map(parseMediaRange)
  const jsonApiRanges = ranges.filter(
    ({ type }) => type === JSON_API_MEDIA_TYPE
  )
  return jsonApiRanges.length > 0
    ? jsonApiRanges.some((range) => range.acceptable && isPlainJsonApi(range))
    : ranges.some(
        ({ type, acceptable }) =>
          acceptable && RANGES_THAT_COVER_JSON_API.has(type)
      )
}

/**
 * Whether a request's content type is JSON:API's media type with a parameter
 * JSON:API does not let a client send.
 *
 * @param {string | undefined} contentType
 */
export const hasUnsupportedParameter = (contentType) => {
  if (contentType === undefined) {
    return false
  }
  const mediaType = parseMediaType(contentType)
  return mediaType.type === JSON_API_MEDIA_TYPE && !isPlainJsonApi(mediaType)
}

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

/** A JSON:API error document. */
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
        ),
        meta: Joi.object()
      })
    )
    .required()
})

/** For a route that takes no query parameter. */
export const noQuerySchema = Joi.object({})

/**
 * A request that failed a route's Joi schema, as Hapi gives it to the route's
 * `failAction`: the Joi error, made a Boom that names the part that failed.
 *
 * @typedef {ValidationError & Boom.Boom & {
 *   output: {
 *     payload: {
 *       validation: { source: 'headers' | 'params' | 'payload' | 'query' | 'state' }
 *     }
 *   }
 * }} ValidationFailure
 */

/**
 * @typedef {(
 *   request: Request,
 *   h: ResponseToolkit,
 *   failure: ValidationFailure
 * ) => never} Refusal
 */

/**
 * A route's `validate` options that check the request with Joi schemas only,
 * so the refusal is only ever given a `ValidationFailure`, though Hapi types a
 * `failAction`'s error as any error or none.
 *
 * @param {{
 *   options?: ValidationOptions,
 *   headers?: ObjectSchema,
 *   params?: ObjectSchema,
 *   payload?: ObjectSchema,
 *   query?: ObjectSchema
 * }} schemas
 * @param {Refusal} refuse
 */
export const validatedByJoi = (schemas, refuse) => ({
  ...schemas,
  /**
   * @param {Request} request
   * @param {ResponseToolkit} h
   * @param {Error | undefined} error
   */
  failAction: (request, h, error) =>
    refuse(request, h, /** @type {ValidationFailure} */ (error))
})

/** @param {ValidationFailure} failure */
export const failedPartOf = (failure) =>
  failure.output.payload.validation.source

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
 * Refuses a resource whose type is not the one the route takes.
 *
 * @param {{ type: string }} data
 * @param {string} type
 */
export const assertResourceType = (data, type) => {
  if (data.type !== type) {
    throw jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: 'type-mismatch',
        title: `The resource's type must be ${type}`,
        source: { pointer: '/data/type' }
      }
    ])
  }
}

/**
 * Refuses an id the client chose, where the server gives the resource its id.
 *
 * @param {object} data
 * @param {string} title
 */
export const assertHasNoId = (data, title) => {
  if (Object.hasOwn(data, 'id')) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      { code: 'client-generated-id', title, source: { pointer: '/data/id' } }
    ])
  }
}

/**
 * Refuses a document that sets an attribute a client cannot set, with an
 * error for each.
 *
 * @param {object} attributes
 * @param {readonly string[]} names - the attributes the client cannot set
 */
export const assertSetsNone = (attributes, names) => {
  const set = names.filter((name) => Object.hasOwn(attributes, name))
  if (set.length > 0) {
    throw jsonApiFailure(
      StatusCodes.FORBIDDEN,
      set.map((name) => ({
        code: 'read-only-attribute',
        title: 'A client cannot set this attribute',
        source: { pointer: `/data/attributes/${name}` }
      }))
    )
  }
}

/**
 * The failure for a query that `noQuerySchema` refused, naming each parameter.
 *
 * @param {ValidationFailure} failure
 */
export const unsupportedQuery = (failure) =>
  jsonApiFailure(
    StatusCodes.BAD_REQUEST,
    failure.details.map(({ path }) => ({
      code: 'unsupported-parameter',
      title: 'The route takes no query parameters',
      source: { parameter: String(path[0]) }
    }))
  )

/**
 * Refuses a request with a query parameter, or whose path does not name what
 * `title` says it should.
 *
 * @param {string} title
 * @returns {Refusal}
 */
export const invalidRequestRefusal = (title) => (_request, _h, failure) => {
  throw failedPartOf(failure) === 'query'
    ? unsupportedQuery(failure)
    : jsonApiFailure(StatusCodes.BAD_REQUEST, [
        { code: 'invalid-path', title, detail: failure.message }
      ])
}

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

/**
 * Turns only the failures that carry JSON:API errors into an error document,
 * for a route whose other failures keep their Boom bodies.
 *
 * @param {import('#common/hapi-types.js').HapiRequest} request
 * @param {HapiResponseToolkit} h
 */
export const respondWithJsonApiFailures = (request, h) => {
  const { response } = request
  return Boom.isBoom(response) && response.data?.errors
    ? asJsonApiErrors(h, response)
    : h.continue
}

/**
 * Refuses a request whose content type, or the response it accepts, JSON:API
 * does not allow.
 *
 * @param {{ headers: Record<string, string | undefined> }} request
 * @param {HapiResponseToolkit} h
 */
export const negotiateJsonApi = ({ headers }, h) => {
  if (hasUnsupportedParameter(headers['content-type'])) {
    throw jsonApiFailure(StatusCodes.UNSUPPORTED_MEDIA_TYPE, [
      {
        code: 'unsupported-media-type-parameter',
        title: `A request body must be ${JSON_API_MEDIA_TYPE} with no parameter but profile`
      }
    ])
  }
  if (!acceptsJsonApi(headers.accept)) {
    throw jsonApiFailure(StatusCodes.NOT_ACCEPTABLE, [
      {
        code: 'not-acceptable',
        title: `The response can only be ${JSON_API_MEDIA_TYPE} with no parameter but profile`
      }
    ])
  }
  return h.continue
}

/**
 * The JSON Pointer to a value in the request document.
 *
 * @param {(string | number)[]} path
 */
const pointerTo = (path) =>
  path
    .map(
      (token) => `/${String(token).replaceAll('~', '~0').replaceAll('/', '~1')}`
    )
    .join('')

/**
 * Refuses a request document that its schema refused, with an error for each
 * value at fault.
 *
 * @param {ValidationError} failure
 */
export const refuseInvalidDocument = (failure) => {
  throw jsonApiFailure(
    StatusCodes.BAD_REQUEST,
    failure.details.map(({ message, path }) => ({
      code: 'invalid-value',
      title: 'A value in the document is not valid',
      detail: message,
      source: { pointer: pointerTo(path) }
    }))
  )
}
