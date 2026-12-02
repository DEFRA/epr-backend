import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from './json-api.js'

/** @import { ValidationError } from 'joi' */
/** @import { HapiRequest, HapiResponseToolkit, HumanCredentials, MachineCredentials } from '#common/hapi-types.js' */

/** For a route that takes no query parameter. */
export const noQuerySchema = Joi.object({})

/**
 * A failed validation, which says what part of the request failed it.
 *
 * @typedef {Error & {
 *   output?: { payload?: { validation?: { source?: string } } }
 * }} ValidationFailure
 */

/** @param {ValidationFailure | undefined} error */
export const failedPartOf = (error) =>
  error?.output?.payload?.validation?.source

/** @param {ValidationFailure | undefined} error */
const unsupportedQuery = (error) =>
  jsonApiFailure(
    StatusCodes.BAD_REQUEST,
    /** @type {ValidationError} */ (error).details.map(({ path }) => ({
      code: 'unsupported-parameter',
      title: 'The route takes no query parameters',
      source: { parameter: String(path[0]) }
    }))
  )

/**
 * A fail action that refuses a query parameter, or a path that fails its
 * schema with the title given.
 *
 * @param {string} invalidPathTitle
 */
export const refuseInvalidRequestOf =
  (invalidPathTitle) =>
  /**
   * @param {unknown} _request
   * @param {unknown} _h
   * @param {ValidationFailure | undefined} error
   */
  (_request, _h, error) => {
    throw failedPartOf(error) === 'query'
      ? unsupportedQuery(error)
      : jsonApiFailure(StatusCodes.BAD_REQUEST, [
          {
            code: 'invalid-path',
            title: invalidPathTitle,
            detail: error?.message
          }
        ])
  }

/** Members JSON:API lets any request document carry, which the server ignores. */
export const optionalDocumentMembers = {
  meta: Joi.object(),
  jsonapi: Joi.object()
}

/**
 * Lets through attributes a client may send but never set, for the handler
 * to refuse.
 *
 * @param {readonly string[]} names
 */
export const readOnly = (names) =>
  Object.fromEntries(names.map((name) => [name, Joi.any()]))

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
 * Refuses an invalid document, with an error for each value at fault.
 *
 * @param {unknown} _request
 * @param {unknown} _h
 * @param {Error | undefined} error
 */
export const refuseInvalidDocument = (_request, _h, error) => {
  const details = /** @type {ValidationError} */ (error).details
  throw jsonApiFailure(
    StatusCodes.BAD_REQUEST,
    details.map(({ message, path }) => ({
      code: 'invalid-value',
      title: 'A value in the document is not valid',
      detail: message,
      source: { pointer: pointerTo(path) }
    }))
  )
}

/**
 * Refuses a resource of another type.
 *
 * @param {{ type: string }} data
 * @param {string} resourceType
 */
export const assertResourceType = ({ type }, resourceType) => {
  if (type !== resourceType) {
    throw jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: 'type-mismatch',
        title: `The resource's type must be ${resourceType}`,
        source: { pointer: '/data/type' }
      }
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

/** A document that gives its resource a type, whatever else it holds. */
const typedDocumentSchema = Joi.object({
  data: Joi.object({ type: Joi.string().required() }).unknown().required()
}).unknown()

/**
 * A fail action for a write. It refuses a resource of another type, then an
 * invalid document, or else hands the request to `refuseInvalidRequest`.
 *
 * @param {string} resourceType
 * @param {(request: HapiRequest, h: HapiResponseToolkit, error?: ValidationFailure) => never} refuseInvalidRequest
 */
export const refuseInvalidWriteOf =
  (resourceType, refuseInvalidRequest) =>
  /**
   * @param {HapiRequest} request
   * @param {HapiResponseToolkit} h
   * @param {ValidationFailure} [error]
   */
  (request, h, error) => {
    if (failedPartOf(error) !== 'payload') {
      return refuseInvalidRequest(request, h, error)
    }
    const typed = typedDocumentSchema.validate(request.payload)
    if (!typed.error) {
      assertResourceType(typed.value.data, resourceType)
    }
    return refuseInvalidDocument(request, h, error)
  }

/**
 * The person making a request, refusing a machine with the title given.
 *
 * @param {MachineCredentials | HumanCredentials} credentials
 * @param {string} machineRefusalTitle
 * @returns {{ id: string, email: string, name?: string }}
 */
export const personOf = (credentials, machineRefusalTitle) => {
  if ('isMachine' in credentials) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      { code: 'not-a-person', title: machineRefusalTitle }
    ])
  }
  const { id, email, name } = credentials
  return { id, email, ...(name === undefined ? {} : { name }) }
}
