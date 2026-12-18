import Joi from 'joi'

import { invalidRequestRefusal } from '#common/helpers/json-api.js'
import { INCOMPLETE_LOADS_STATUS } from '../index.js'

/**
 * @import { IncompleteLoadsKey } from '../application/status.js'
 * @import { IncompleteLoadsStatus } from '../index.js'
 */

export const RESOURCE_TYPE = 'incompleteLoads'

/**
 * Asymmetric across kinds, as ADR-0053 addresses the ledger. It takes
 * placeholders too, to give the routes' paths.
 *
 * @param {Record<'organisationNumber' | 'registrationNumber', string> & {
 *   accredited: boolean,
 *   year: number | string
 * }} key
 */
export const addressOf = ({
  organisationNumber,
  registrationNumber,
  accredited,
  year
}) => {
  const registration = `/organisations/${organisationNumber}/registrations/${registrationNumber}`
  return accredited
    ? `${registration}/accreditations/${year}/incomplete-loads`
    : `${registration}/incomplete-loads/${year}`
}

/** @param {boolean} accredited */
export const checkPath = (accredited) =>
  addressOf({
    organisationNumber: '{organisationNumber}',
    registrationNumber: '{registrationNumber}',
    accredited,
    year: '{year}'
  })

const RECORDS = '/records.csv'

/** @param {boolean} accredited */
export const recordsPath = (accredited) => `${checkPath(accredited)}${RECORDS}`

/**
 * Names the accreditation slot rather than the accreditation, which an empty
 * slot lacks, so the id is the same in every state and never another kind's.
 *
 * @param {IncompleteLoadsKey} key
 */
export const idOf = ({
  organisationNumber,
  registrationNumber,
  accredited,
  year
}) =>
  [organisationNumber, registrationNumber, accredited && 'accreditations', year]
    .filter(Boolean)
    .join('/')

/**
 * @param {IncompleteLoadsKey} key
 * @param {IncompleteLoadsStatus} status
 */
export const toResource = (key, status) => {
  const self = addressOf(key)
  return {
    type: RESOURCE_TYPE,
    id: idOf(key),
    links: {
      self,
      ...(status === INCOMPLETE_LOADS_STATUS.AVAILABLE && {
        records: `${self}${RECORDS}`
      })
    },
    attributes: { status }
  }
}

export const checkResponseSchema = Joi.object({
  data: Joi.object({
    type: Joi.string().valid(RESOURCE_TYPE).required(),
    id: Joi.string().required(),
    links: Joi.object({
      self: Joi.string().required(),
      records: Joi.string()
    })
      .label('IncompleteLoadsResourceLinks')
      .required(),
    attributes: Joi.object({
      status: Joi.string()
        .valid(...Object.values(INCOMPLETE_LOADS_STATUS))
        .label('IncompleteLoadsStatus')
        .required()
    })
      .label('IncompleteLoadsAttributes')
      .required()
  })
    .label('IncompleteLoadsResource')
    .required(),
  links: Joi.object({ self: Joi.string().required() })
    .label('IncompleteLoadsLinks')
    .required()
}).label('IncompleteLoadsResponse')

export const refuseInvalidRequest = invalidRequestRefusal(
  "The path does not name a registration's stream for a year"
)
