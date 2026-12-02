import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from './json-api.js'
import {
  RESOURCE_TYPE,
  failedPartOf,
  refuseInvalidRequest
} from './resource.js'
import { refuseInvalidDocument } from './write.schema.js'

/** @import { HapiRequest, HapiResponseToolkit, HumanCredentials, MachineCredentials } from '#common/hapi-types.js' */
/** @import { Flagger } from '../repository/port.js' */
/** @import { ValidationFailure } from './resource.js' */

/**
 * The person flagging the site. Only a person flags, so a machine is refused.
 *
 * @param {MachineCredentials | HumanCredentials} credentials
 * @returns {Flagger}
 */
export const flaggerOf = (credentials) => {
  if ('isMachine' in credentials) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      { code: 'not-a-person', title: 'Only a person can flag a site' }
    ])
  }
  const { id, email, name } = credentials
  return { id, email, ...(name === undefined ? {} : { name }) }
}

/**
 * Refuses a resource whose type is not a flag's.
 *
 * @param {{ type: string }} data
 */
export const assertIsFlag = ({ type }) => {
  if (type !== RESOURCE_TYPE) {
    throw jsonApiFailure(StatusCodes.CONFLICT, [
      {
        code: 'type-mismatch',
        title: `The resource's type must be ${RESOURCE_TYPE}`,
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
 * Refuses a document whose resource is not a flag, then one that is not a
 * valid flag, or else a request `refuseInvalidRequest` refuses.
 *
 * @param {HapiRequest} request
 * @param {HapiResponseToolkit} h
 * @param {ValidationFailure} [error]
 */
export const refuseInvalidWrite = (request, h, error) => {
  if (failedPartOf(error) !== 'payload') {
    return refuseInvalidRequest(request, h, error)
  }
  const typed = typedDocumentSchema.validate(request.payload)
  if (!typed.error) {
    assertIsFlag(typed.value.data)
  }
  return refuseInvalidDocument(request, h, error)
}
