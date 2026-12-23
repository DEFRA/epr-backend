import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from '#common/helpers/json-api-failure.js'
import {
  assertResourceType,
  failedPartOf,
  refuseInvalidDocument
} from '#common/helpers/json-api.js'
import { RESOURCE_TYPE, refuseInvalidRequest } from './resource.js'

/** @import { Request, ResponseToolkit } from '@hapi/hapi' */
/** @import { HumanCredentials, MachineCredentials } from '#common/hapi-types.js' */
/** @import { ValidationFailure } from '#common/helpers/json-api.js' */
/** @import { DecisionMaker } from '../repository/port.js' */

/**
 * The 409 for a counterpart that holds a copy another decision has chosen.
 */
export const counterpartAlreadyChosen = () =>
  jsonApiFailure(StatusCodes.CONFLICT, [
    {
      code: 'counterpart-already-chosen',
      title: 'Another decision has already chosen a copy in the counterpart',
      source: { pointer: '/data/attributes/counterpart' }
    }
  ])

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
export const assertIsDecision = (data) =>
  assertResourceType(data, RESOURCE_TYPE)

/** A document that gives its resource a type, whatever else it holds. */
const typedDocumentSchema = Joi.object({
  data: Joi.object({ type: Joi.string().required() }).unknown().required()
}).unknown()

/**
 * Refuses a document whose resource is not a decision, then one that is not a
 * valid decision, or else a request `refuseInvalidRequest` refuses.
 *
 * @param {Request} request
 * @param {ResponseToolkit} h
 * @param {ValidationFailure} failure
 * @returns {never}
 */
export const refuseInvalidWrite = (request, h, failure) => {
  if (failedPartOf(failure) !== 'payload') {
    return refuseInvalidRequest(request, h, failure)
  }
  const typed = typedDocumentSchema.validate(request.payload)
  if (!typed.error) {
    assertIsDecision(typed.value.data)
  }
  return refuseInvalidDocument(failure)
}
