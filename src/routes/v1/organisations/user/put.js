import {
  addOrUpdateOrganisationUser,
  ORGANISATION_USER_RESULTS
} from './add-or-update-organisation-user.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { auditOrganisationUserAdded } from './audit-organisation-user.js'
import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'

/** @import { HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OrganisationParams } from '#routes/organisations/natural-keys.js' */
/** @import { ResolvedRecords, ResolvedRequest } from '#routes/organisations/at-natural-keys.js' */

/** The rule hapi compiles `schema: false` to, built with the app's Joi so hapi-swagger can read it. */
const noContent = Joi.object({}).allow(null).label('NoContent')

/**
 * Adds the user in the token to the organisation, or updates their details.
 */
export const organisationsUserPut = {
  method: 'PUT',
  options: {
    auth: { scope: [SCOPES.organisationWrite] },
    tags: ['api'],
    response: {
      schema: noContent,
      status: { [StatusCodes.NO_CONTENT]: noContent }
    }
  },
  /**
   * @param {ResolvedRequest & {
   *   app: ResolvedRecords,
   *   params: OrganisationParams,
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { organisationId, organisationNumber } = request.params
    const {
      decoded: { payload: tokenPayload }
    } = /** @type {import('#common/hapi-types.js').DefraIdArtifacts} */ (
      request.auth.artifacts
    )

    const result = await addOrUpdateOrganisationUser(
      request,
      tokenPayload,
      request.app.storedOrganisation
    )

    if (
      result.outcome === ORGANISATION_USER_RESULTS.USER_ADDED ||
      result.outcome === ORGANISATION_USER_RESULTS.USER_UPDATED
    ) {
      await auditOrganisationUserAdded(
        request,
        { organisationId, organisationNumber },
        result
      )
    }

    return h.response().code(StatusCodes.NO_CONTENT)
  }
}
