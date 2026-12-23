import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

import { orsIdKey } from '#common/validation/overseas-site-schema.js'
import {
  ORGANISATION_NUMBER_PATTERN,
  REGISTRATION_NUMBER_PATTERN,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { jsonApiFailure } from '#common/helpers/json-api-failure.js'
import { invalidRequestRefusal } from '#common/helpers/json-api.js'

/** @import { Application, DecisionKey, OverseasSiteRecord } from '../repository/port.js' */

export const RESOURCE_TYPE = 'overseasSiteMatchDecisions'

export const decisionsPath = '/overseas-site-match-decisions'

/** The type of a registration's ORS ID changes, sent to apply them. */
export const CORRECTION_TYPE = 'orsIdCorrections'

export const correctionsPath = '/ors-id-corrections'

/** The type of a registration's ORS ID changes, sent to preview them. */
export const PREVIEW_TYPE = 'orsIdCorrectionPreviews'

export const previewsPath = '/ors-id-correction-previews'

/**
 * The address of a site's decision. It takes placeholders too, to give the
 * route's path.
 *
 * @param {Record<keyof DecisionKey, string>} key
 */
export const addressOf = ({ organisationNumber, registrationNumber, orsId }) =>
  `/organisations/${organisationNumber}/registrations/${registrationNumber}/overseas-sites/${orsId}/match-decision`

export const decisionPath = addressOf({
  organisationNumber: '{organisationNumber}',
  registrationNumber: '{registrationNumber}',
  orsId: '{orsId}'
})

/** @param {DecisionKey} key */
export const idOf = ({ organisationNumber, registrationNumber, orsId }) =>
  `${organisationNumber}/${registrationNumber}/${orsId}`

/** @param {Application} application */
const applicationAttribute = ({ appliedAt, ...application }) => ({
  ...application,
  appliedAt: appliedAt.toISOString()
})

/**
 * The site's record as a JSON:API resource object. A site no person decided
 * has no decision attributes, and a site whose registration has not been
 * applied has no `application`. One applied more than once has
 * `earlierApplications` too.
 *
 * @param {OverseasSiteRecord} record
 */
export const toResource = (record) => ({
  type: RESOURCE_TYPE,
  id: idOf(record),
  links: { self: addressOf(record) },
  attributes: {
    organisationNumber: record.organisationNumber,
    registrationNumber: record.registrationNumber,
    orsId: record.orsId,
    ...('decidedBy' in record
      ? {
          counterpart: record.counterpart,
          reason: record.reason,
          decidedBy: record.decidedBy,
          decidedAt: record.decidedAt.toISOString()
        }
      : {}),
    ...(record.application
      ? { application: applicationAttribute(record.application) }
      : {}),
    ...(record.earlierApplications
      ? {
          earlierApplications:
            record.earlierApplications.map(applicationAttribute)
        }
      : {})
  }
})

/** The values that name a 2026 overseas site. */
export const decisionKey = {
  organisationNumber: Joi.string()
    .pattern(ORGANISATION_NUMBER_PATTERN)
    .required(),
  registrationNumber: Joi.string()
    .pattern(REGISTRATION_NUMBER_PATTERN)
    .required(),
  orsId: orsIdKey.required()
}

/** The path that names a 2026 overseas site. */
export const decisionKeySchema = Joi.object(decisionKey)

/**
 * The key of the site that values from outside name, once they are valid.
 *
 * @param {Record<keyof DecisionKey, string>} values
 * @returns {DecisionKey}
 */
export const keyOf = ({ organisationNumber, registrationNumber, orsId }) => ({
  organisationNumber: toOrganisationNumber(organisationNumber),
  registrationNumber: toRegistrationNumber(registrationNumber),
  orsId
})

/** The failure for a site with no decision. */
export const noDecision = () =>
  jsonApiFailure(StatusCodes.NOT_FOUND, [
    {
      code: 'no-decision',
      title: 'No decision has been recorded for this overseas site'
    }
  ])

export const refuseInvalidRequest = invalidRequestRefusal(
  'The path does not name a 2026 overseas site'
)
