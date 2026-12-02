import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from './json-api.js'
import {
  RESOURCE_TYPE,
  failedPartOf,
  refuseInvalidRequest
} from './resource.js'
import { refuseInvalidDocument } from './write.schema.js'

/** @import { HapiRequest, HapiResponseToolkit, HumanCredentials, MachineCredentials } from '#common/hapi-types.js' */
/** @import { DecisionMaker } from '../repository/port.js' */
/** @import { ValidationFailure } from './resource.js' */

/**
 * The person making the decision. Only a person decides, so a machine is
 * refused.
 *
 * @param {MachineCredentials | HumanCredentials} credentials
 * @returns {DecisionMaker}
 */
export const decisionMakerOf = (credentials) => {
  if ('isMachine' in credentials) {
    throw jsonApiFailure(StatusCodes.FORBIDDEN, [
      { code: 'not-a-person', title: 'Only a person can record a decision' }
    ])
  }
  const { id, email, name } = credentials
  return { id, email, ...(name === undefined ? {} : { name }) }
}

/**
 * Refuses a resource whose type is not a decision's.
 *
 * @param {{ type: string }} data
 */
export const assertIsDecision = ({ type }) => {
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

/**
 * Refuses a document that is not a decision, or else a request
 * `refuseInvalidRequest` refuses.
 *
 * @param {HapiRequest} request
 * @param {HapiResponseToolkit} h
 * @param {ValidationFailure} [error]
 */
export const refuseInvalidWrite = (request, h, error) =>
  failedPartOf(error) === 'payload'
    ? refuseInvalidDocument(request, h, error)
    : refuseInvalidRequest(request, h, error)
