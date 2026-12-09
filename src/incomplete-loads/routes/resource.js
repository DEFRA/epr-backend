import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from '#common/helpers/json-api.js'

/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */

export const RESOURCE_TYPE = 'incompleteLoads'

/**
 * The check's address: the year follows the resource for a registered-only
 * stream, and sits in the accreditation slot for an accredited one (ADR-0053).
 *
 * @param {WasteBalanceLedgerId} ledgerId
 */
export const addressOf = ({
  organisationNumber,
  registrationNumber,
  accreditationNumber,
  year
}) => {
  const registration = `/organisations/${organisationNumber}/registrations/${registrationNumber}`
  return accreditationNumber === null
    ? `${registration}/incomplete-loads/${year}`
    : `${registration}/accreditations/${year}/incomplete-loads`
}

/**
 * The stream's ledger id. Unlike the path, it names the accreditation, as the
 * two streams' paths would otherwise give the same id.
 *
 * @param {WasteBalanceLedgerId} ledgerId
 */
export const idOf = ({
  organisationNumber,
  registrationNumber,
  accreditationNumber,
  year
}) =>
  [organisationNumber, registrationNumber, year, accreditationNumber]
    .filter((key) => key !== null)
    .join('/')

/**
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {boolean} hasIncompleteLoads
 */
export const toResource = (ledgerId, hasIncompleteLoads) => {
  const self = addressOf(ledgerId)
  return {
    type: RESOURCE_TYPE,
    id: idOf(ledgerId),
    links: {
      self,
      ...(hasIncompleteLoads && { records: `${self}/records.csv` })
    },
    attributes: { hasIncompleteLoads }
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
      hasIncompleteLoads: Joi.boolean().required()
    }).required()
  }).required(),
  links: Joi.object({ self: Joi.string().required() }).required()
})

/** The failure for an accreditation slot the registration holds nothing in. */
export const noAccreditation = () =>
  jsonApiFailure(StatusCodes.NOT_FOUND, [
    {
      code: 'no-accreditation',
      title: 'The registration holds no accreditation for this year'
    }
  ])

/**
 * Refuses a request whose path names no stream. Hapi always gives a failed
 * validation's error.
 *
 * @param {unknown} _request
 * @param {unknown} _h
 * @param {Error | undefined} error
 */
export const refuseInvalidPath = (_request, _h, error) => {
  throw jsonApiFailure(StatusCodes.BAD_REQUEST, [
    {
      code: 'invalid-path',
      title: 'The path does not name a registration’s stream for a year',
      detail: /** @type {Error} */ (error).message
    }
  ])
}
