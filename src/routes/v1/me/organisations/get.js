import { toWireOrgId } from '#common/helpers/organisation-wire.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { getOrgDataFromDefraIdToken } from '#common/helpers/auth/roles/helpers.js'
import {
  auditOrganisationsDiscovery,
  auditTokenValidationFailed
} from '#auditing/organisations-discovery.js'
import Boom from '@hapi/boom'
import Joi from 'joi'
import { validatedResponse } from '#common/helpers/response-validation.js'
import { StatusCodes } from 'http-status-codes'

/** @import { TypedLogger } from '#common/hapi-types.js' */

/**
 * @typedef {{
 *   id: string
 *   name: string
 * }} DefraOrgSummary
 */

/**
 * @typedef {{
 *   id: string
 *   name: string
 *   orgId: number
 *   referenceNumber: string
 * }} EprOrganisationSummary
 */

/**
 * @typedef {EprOrganisationSummary & {
 *   linkedBy: {
 *     email: string
 *     id: string
 *   }
 *   linkedAt: string
 * }} LinkedDefraOrganisation
 */

/**
 * @typedef {{
 *   current: DefraOrgSummary
 *   linked: LinkedDefraOrganisation | null
 *   unlinked: EprOrganisationSummary[]
 * }} UserOrganisationsResponse
 */

/**
 * Extract loggable organization info (org name and current flag)
 *
 * @param {import('#common/helpers/auth/types.js').DefraIdRelationship[]} orgInfo - Array of organization relationships
 * @returns {Array<{defraIdOrgName: string | undefined, isCurrent: boolean}>} Array of objects with defraIdOrgName and isCurrent
 */
const getLoggableOrgInfo = (orgInfo) =>
  orgInfo.map((org) => ({
    defraIdOrgName: org.defraIdOrgName,
    isCurrent: org.isCurrent
  }))

/**
 * Get current Defra ID details from token relationships
 *
 * @param {import('#common/helpers/auth/types.js').DefraIdRelationship[]} defraIdRelationships
 * @param {TypedLogger} logger
 * @returns {DefraOrgSummary}
 */
const getCurrentDetailsFromToken = (defraIdRelationships, logger) => {
  const currentOrg = defraIdRelationships.find((org) => org.isCurrent)

  // Token should always have a current organisation
  if (!currentOrg?.defraIdOrgId || !currentOrg?.defraIdOrgName) {
    const loggableOrgInfo = getLoggableOrgInfo(defraIdRelationships)
    logger.warn({
      message: `User token missing organisation information. relationshipsCount: ${defraIdRelationships.length}, orgInfo: ${JSON.stringify(loggableOrgInfo)}`
    })

    throw Boom.forbidden(
      'User is not associated with any organisation. Please contact help desk.'
    )
  }

  return {
    id: currentOrg.defraIdOrgId,
    name: currentOrg.defraIdOrgName
  }
}

/**
 * @param {import('#common/hapi-types.js').HapiRequest} request
 * @param {import('#common/helpers/auth/types.js').DefraIdRelationship[]} defraIdRelationships
 * @returns {Promise<DefraOrgSummary>}
 */
const tryGetCurrentDetailsFromToken = async (request, defraIdRelationships) => {
  const { logger } = request
  try {
    return getCurrentDetailsFromToken(defraIdRelationships, logger)
  } catch (err) {
    try {
      await auditTokenValidationFailed(request, {
        defraIdRelationships,
        error: /** @type {Error} */ (err).message
      })
    } catch (auditErr) {
      logger.error({
        message: `Failed to audit token validation failure: ${/** @type {Error} */ (auditErr).message}`
      })
    }
    throw err
  }
}

const epr = {
  id: Joi.string().required(),
  name: Joi.string().required(),
  orgId: Joi.number().required(),
  referenceNumber: Joi.string().required()
}

const userOrganisationsResponseSchema = Joi.object({
  organisations: Joi.object({
    current: Joi.object({
      id: Joi.string().required(),
      name: Joi.string().required()
    })
      .label('CurrentDefraOrganisation')
      .required(),
    linked: Joi.object({
      ...epr,
      linkedBy: Joi.object({
        email: Joi.string().required(),
        id: Joi.string().required()
      })
        .label('UserOrganisationLinkedBy')
        .required(),
      linkedAt: Joi.date().required()
    })
      .label('LinkedEprOrganisation')
      .allow(null)
      .required(),
    unlinked: Joi.array()
      .items(Joi.object(epr).label('UnlinkedEprOrganisation'))
      .label('UnlinkedEprOrganisations')
      .required()
  })
    .label('UserOrganisationsByLink')
    .required()
}).label('UserOrganisations')

export const organisationsLinkedGetAll = {
  method: 'GET',
  path: '/v1/me/organisations',
  options: {
    auth: {
      scope: [SCOPES.organisationLinkedRead]
    },
    tags: ['api'],
    response: validatedResponse(userOrganisationsResponseSchema)
  },
  /**
   * @param {import('#common/hapi-types.js').HapiRequest} request
   * @param {import('#common/hapi-types.js').HapiResponseToolkit} h
   * @returns {Promise<import('#common/hapi-types.js').HapiResponseObject>}
   */
  handler: async (request, h) => {
    const { organisationLinkingRepository, auth, logger } = request

    const { email } =
      /** @type {import('#common/hapi-types.js').HumanCredentials} */ (
        auth.credentials
      )

    const {
      decoded: { payload: tokenPayload }
    } = /** @type {import('#common/hapi-types.js').DefraIdArtifacts} */ (
      auth.artifacts
    )
    const defraIdRelationships = getOrgDataFromDefraIdToken(tokenPayload)

    const current = await tryGetCurrentDetailsFromToken(
      request,
      defraIdRelationships
    )

    const [linkedOrg, linkableOrgs] = await Promise.all([
      organisationLinkingRepository.findByLinkedDefraOrgId(current.id),
      organisationLinkingRepository.findAllLinkableForUser(email)
    ])

    const linked = linkedOrg?.linkedDefraOrganisation
      ? {
          id: linkedOrg.id,
          name: linkedOrg.linkedDefraOrganisation.orgName,
          orgId: toWireOrgId(linkedOrg.organisationNumber),
          referenceNumber: linkedOrg.id,
          linkedBy: linkedOrg.linkedDefraOrganisation.linkedBy,
          linkedAt: linkedOrg.linkedDefraOrganisation.linkedAt
        }
      : null

    const unlinked = linkableOrgs.map((unlinkedOrg) => ({
      id: unlinkedOrg.id,
      name: unlinkedOrg.companyDetails.name,
      orgId: toWireOrgId(unlinkedOrg.organisationNumber),
      referenceNumber: unlinkedOrg.id
    }))

    try {
      await auditOrganisationsDiscovery(request, {
        defraIdOrg: current,
        defraIdRelationships,
        linkedOrg,
        linkableOrgs
      })
    } catch (err) {
      logger.error({
        message: `Failed to audit organisations discovery: ${/** @type {Error} */ (err).message}`
      })
    }

    /** @type {{ organisations: UserOrganisationsResponse }} */
    const payload = { organisations: { current, linked, unlinked } }
    return h.response(payload).code(StatusCodes.OK)
  }
}
