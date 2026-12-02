import { StatusCodes } from 'http-status-codes'

import { jsonApiFailure } from '#common/json-api/json-api.js'
import { refuseInvalidRequestOf } from '#common/json-api/refusals.js'

/** @import { FlagKey, OverseasSiteInvestigationFlag } from '../repository/port.js' */

export const RESOURCE_TYPE = 'overseasSiteInvestigationFlags'

export const flagsPath = '/overseas-site-investigation-flags'

/**
 * The address of a site's flag. It takes placeholders too, to give the route's
 * path.
 *
 * @param {Record<keyof FlagKey, string>} key
 */
export const addressOf = ({ organisationNumber, registrationNumber, orsId }) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/overseas-sites/${orsId}/investigation-flag`

export const flagPath = addressOf({
  organisationNumber: '{organisationNumber}',
  registrationNumber: '{registrationNumber}',
  orsId: '{orsId}'
})

/**
 * The flag as a JSON:API resource object.
 *
 * @param {OverseasSiteInvestigationFlag} flag
 */
export const toResource = (flag) => ({
  type: RESOURCE_TYPE,
  id: `${flag.organisationNumber}/${flag.registrationNumber}/${flag.orsId}`,
  links: { self: addressOf(flag) },
  attributes: {
    organisationNumber: flag.organisationNumber,
    registrationNumber: flag.registrationNumber,
    orsId: flag.orsId,
    note: flag.note,
    flaggedBy: flag.flaggedBy,
    flaggedAt: flag.flaggedAt.toISOString()
  }
})

/** The failure for a site with no flag. */
export const noFlag = () =>
  jsonApiFailure(StatusCodes.NOT_FOUND, [
    {
      code: 'no-flag',
      title: 'This overseas site has no investigation flag'
    }
  ])

/**
 * Refuses a request that carries a query parameter, or whose path names no
 * 2026 overseas site.
 */
export const refuseInvalidRequest = refuseInvalidRequestOf(
  'The path does not name a 2026 overseas site'
)
