import { StatusCodes } from 'http-status-codes'

import { SCOPES } from '#common/helpers/auth/constants.js'
import { getAuthConfig } from '#common/helpers/auth/get-auth-config.js'
import { decemberWasteControlModeFor } from '#packaging-recycling-notes/domain/december-waste-control-mode.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { PrnKeys, PrnRecords } from './at-prn-keys.js' */

/**
 * Which December Waste declaration control an accreditation should be shown
 * (PAE-1913, PAE-1922): `manual` or `pool`, a fixed property of its type (see
 * december-waste-control-mode.js). Whether December waste can be declared
 * today is the December waste declaration window's (ADR 0064).
 */
export const packagingRecyclingNotesDecemberEligibility = {
  method: 'GET',
  options: {
    auth: getAuthConfig([SCOPES.organisationRead]),
    tags: ['api']
  },
  /**
   * @param {HapiRequest & { params: PrnKeys, app: PrnRecords }} request
   * @param {HapiResponseToolkit} h - Hapi response toolkit
   */
  handler: async (request, h) =>
    h
      .response({ mode: decemberWasteControlModeFor(request.app.registration) })
      .code(StatusCodes.OK)
}
