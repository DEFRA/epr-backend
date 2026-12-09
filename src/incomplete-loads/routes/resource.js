import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import {
  failedPartOf,
  jsonApiFailure,
  unsupportedQuery
} from '#common/helpers/json-api.js'
import { INCOMPLETE_LOADS_STATUS } from '../index.js'

/**
 * @import { ValidationFailure } from '#common/helpers/json-api.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { IncompleteLoadsStatus } from '../index.js'
 *
 * @typedef {{
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   accredited: boolean,
 *   year: Year
 * }} StreamKey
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

/**
 * Names the accreditation slot rather than the accreditation, which an empty
 * slot lacks, so the id is the same in every state and never another kind's.
 *
 * @param {StreamKey} key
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
 * @param {StreamKey} key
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
        records: `${self}/records.csv`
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
    }).required(),
    attributes: Joi.object({
      status: Joi.string()
        .valid(...Object.values(INCOMPLETE_LOADS_STATUS))
        .required()
    }).required()
  }).required(),
  links: Joi.object({ self: Joi.string().required() }).required()
})

/**
 * Hapi always gives a failed validation's error.
 *
 * @param {unknown} _request
 * @param {unknown} _h
 * @param {ValidationFailure | undefined} error
 */
export const refuseInvalidRequest = (_request, _h, error) => {
  throw failedPartOf(error) === 'query'
    ? unsupportedQuery(error)
    : jsonApiFailure(StatusCodes.BAD_REQUEST, [
        {
          code: 'invalid-path',
          title: 'The path does not name a registration’s stream for a year',
          detail: /** @type {Error} */ (error).message
        }
      ])
}
