import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from '#common/json-api/json-api.js'
import {
  assertResourceType,
  personOf,
  refuseInvalidWriteOf
} from '#common/json-api/refusals.js'
import { RESOURCE_TYPE, refuseInvalidRequest } from './resource.js'

/** @import { HumanCredentials, MachineCredentials } from '#common/hapi-types.js' */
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
export const decisionMakerOf = (credentials) =>
  personOf(credentials, 'Only a person can record a decision')

/**
 * Refuses a resource whose type is not a decision's.
 *
 * @param {{ type: string }} data
 */
export const assertIsDecision = (data) =>
  assertResourceType(data, RESOURCE_TYPE)

/**
 * Refuses a document whose resource is not a decision, then one that is not a
 * valid decision, or else a request `refuseInvalidRequest` refuses.
 */
export const refuseInvalidWrite = refuseInvalidWriteOf(
  RESOURCE_TYPE,
  refuseInvalidRequest
)
