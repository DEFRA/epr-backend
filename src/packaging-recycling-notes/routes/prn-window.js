import Boom from '@hapi/boom'
import { StatusCodes } from 'http-status-codes'
import Joi from 'joi'

import { SCOPES } from '#common/helpers/auth/constants.js'
import {
  invalidRequestRefusal,
  jsonApiResponse,
  negotiateJsonApi,
  noQuerySchema,
  respondWithJsonApiErrors,
  validatedByJoi
} from '#common/helpers/json-api.js'
import { ACCREDITATION_STATUS } from '#domain/organisations/model.js'
import {
  accreditationIdentifier,
  accreditationRelationshipSchema
} from '#organisation-read-model/index.js'

/**
 * @import { RouteOptionsValidate } from '@hapi/hapi'
 * @import { HapiResponseToolkit } from '#common/hapi-types.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { OrganisationNumber, RegistrationNumber } from '#domain/organisations/numbers.js'
 * @import { PrnKeyedRequest } from './at-prn-keys.js'
 */

/**
 * @typedef {{
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber,
 *   year: Year
 * }} PrnWindowKey
 */

/**
 * A window served beside an accreditation's PRNs (ADR 0064): its JSON:API
 * type, the path segment after `packaging-recycling-notes`, and its response
 * schema.
 * @typedef {{ type: string, segment: string, responseSchema: Joi.ObjectSchema }} PrnWindowResource
 */

/**
 * @typedef {{
 *   name: string,
 *   type: string,
 *   statuses: Readonly<Record<string, string>>,
 *   closedReasons: Readonly<Record<string, string>>,
 *   period: Joi.ObjectSchema
 * }} PrnWindowDocument
 */

const refuseInvalidRequest = invalidRequestRefusal(
  'The path does not name an accreditation'
)

/**
 * @template Window
 * @param {Pick<PrnWindowResource, 'type' | 'segment'>} resource
 * @param {PrnWindowKey} key
 * @param {Window} window
 */
export const toPrnWindowResource = ({ type, segment }, key, window) => ({
  type,
  id: `${key.organisationNumber}/${key.registrationNumber}/${key.year}`,
  attributes: window,
  relationships: { accreditation: { data: accreditationIdentifier(key) } },
  links: {
    self: `/organisations/${key.organisationNumber}/registrations/${key.registrationNumber}/accreditations/${key.year}/packaging-recycling-notes/${segment}`
  }
})

/**
 * @param {PrnWindowDocument} document
 */
export const prnWindowDocumentSchema = ({
  name,
  type,
  statuses,
  closedReasons,
  period
}) =>
  Joi.object({
    data: Joi.object({
      type: Joi.string().valid(type).required().label(`${name}Type`),
      id: Joi.string().required(),
      attributes: Joi.object({
        status: Joi.string()
          .valid(...Object.values(statuses))
          .required()
          .label(`${name}Status`),
        reason: Joi.string()
          .valid(...Object.values(closedReasons))
          .when('status', {
            is: statuses.CLOSED,
            then: Joi.required(),
            otherwise: Joi.forbidden()
          })
          .label(`${name}ClosedReason`),
        period
      })
        .required()
        .label(`${name}Attributes`),
      relationships: Joi.object({
        accreditation: accreditationRelationshipSchema.required()
      })
        .required()
        .label(`${name}Relationships`),
      links: Joi.object({ self: Joi.string().required() })
        .required()
        .label(`${name}Links`)
    })
      .required()
      .label(name),
    links: Joi.object({ self: Joi.string().required() })
      .required()
      .label(`${name}DocumentLinks`)
  }).label(`${name}Document`)

/**
 * The window of the accreditation it sits beside. Mounted by `atPrnKeys`, so a
 * year the registration holds no accreditation for is not found.
 * @template Window
 * @param {PrnWindowResource} resource
 * @param {(year: Year, now: Date) => Window} windowOf
 */
export const prnWindowGet = (resource, windowOf) => ({
  method: 'GET',
  options: {
    auth: { scope: [SCOPES.organisationRead] },
    tags: ['api'],
    ext: {
      onPreAuth: { method: negotiateJsonApi },
      onPreResponse: { method: respondWithJsonApiErrors }
    },
    /** @type {RouteOptionsValidate} */
    validate: validatedByJoi({ query: noQuerySchema }, refuseInvalidRequest),
    response: { status: { [StatusCodes.OK]: resource.responseSchema } }
  },
  /**
   * @param {PrnKeyedRequest} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    // A cancelled accreditation's PRNs are refused whatever the date, so it
    // has no window (ADR 0064).
    if (
      request.app.accreditation.status.current ===
      ACCREDITATION_STATUS.CANCELLED
    ) {
      throw Boom.notFound('Accreditation cancelled')
    }
    const data = toPrnWindowResource(
      resource,
      request.params,
      windowOf(request.params.year, new Date())
    )
    return jsonApiResponse(
      h,
      { data, links: { self: data.links.self } },
      StatusCodes.OK
    )
  }
})
