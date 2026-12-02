import {
  assertResourceType,
  personOf,
  refuseInvalidWriteOf
} from '#common/json-api/refusals.js'
import { RESOURCE_TYPE, refuseInvalidRequest } from './resource.js'

/** @import { HumanCredentials, MachineCredentials } from '#common/hapi-types.js' */
/** @import { Flagger } from '../repository/port.js' */

/**
 * The person flagging the site. Only a person flags, so a machine is refused.
 *
 * @param {MachineCredentials | HumanCredentials} credentials
 * @returns {Flagger}
 */
export const flaggerOf = (credentials) =>
  personOf(credentials, 'Only a person can flag a site')

/**
 * Refuses a resource whose type is not a flag's.
 *
 * @param {{ type: string }} data
 */
export const assertIsFlag = (data) => assertResourceType(data, RESOURCE_TYPE)

/**
 * Refuses a document whose resource is not a flag, then one that is not a
 * valid flag, or else a request `refuseInvalidRequest` refuses.
 */
export const refuseInvalidWrite = refuseInvalidWriteOf(
  RESOURCE_TYPE,
  refuseInvalidRequest
)
