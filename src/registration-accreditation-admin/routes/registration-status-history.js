import Boom from '@hapi/boom'
import { logResponseViolation } from '#common/helpers/log-response-violation.js'
import { statusChangeResponseSchema } from './status-history-response.schema.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { StatusCodes } from 'http-status-codes'
import { auditOrganisationUpdate } from '#root/auditing/organisations.js'
import { assertRegistrationStatusTransitionValid } from '#domain/organisations/status.js'
import { MIN_YEAR } from '#common/validation/year-schema.js'
import { utcYearOf } from '#common/helpers/dates/year.js'
import { registrationStatusHistoryPayloadSchema } from './registration-status-history.schema.js'

/** @typedef {import('#repositories/organisations/administration-port.js').OrganisationAdministrationRepository} OrganisationAdministrationRepository */
/** @typedef {import('../repository/port.js').RegistrationAccreditationAdminRepository} RegistrationAccreditationAdminRepository */
/** @typedef {import('#repositories/organisations/administration-port.js').OrganisationReplacement} OrganisationReplacement */
/** @typedef {import('#system-logs/index.js').SystemLogsRepository} SystemLogsRepository */
/** @typedef {import('#domain/organisations/model.js').StoredRegistrationStatus} StoredRegistrationStatus */
/** @import { RegistrationNumber } from '#domain/organisations/numbers.js' */

export const registrationStatusHistoryPath =
  '/v1/organisations/{organisationId}/registrations/{registrationId}/status-history'

export const registrationStatusHistory = {
  method: 'POST',
  path: registrationStatusHistoryPath,
  options: {
    auth: {
      scope: [SCOPES.adminWrite]
    },
    tags: ['api', 'admin'],
    validate: {
      payload: registrationStatusHistoryPayloadSchema
    },
    response: {
      status: { [StatusCodes.OK]: statusChangeResponseSchema },
      failAction: logResponseViolation
    }
  },

  /**
   * @param {import('#common/hapi-types.js').HapiRequest<
   *    { fromStatus: StoredRegistrationStatus, toStatus: StoredRegistrationStatus } |
   *    {
   *      fromStatus: StoredRegistrationStatus,
   *      toStatus: StoredRegistrationStatus,
   *      validFrom: string,
   *      registrationNumber: RegistrationNumber
   *    }
   * > & {
   *    organisationAdministrationRepository: OrganisationAdministrationRepository,
   *    registrationAccreditationAdminRepository: RegistrationAccreditationAdminRepository,
   *    systemLogsRepository: SystemLogsRepository,
   *    params: { organisationId: string, registrationId: string }
   * }} request
   * @param {import('@hapi/hapi').ResponseToolkit} h
   * @returns {Promise<import('@hapi/hapi').ResponseObject>}
   */
  handler: async (request, h) => {
    const {
      organisationAdministrationRepository,
      registrationAccreditationAdminRepository
    } = request
    const { organisationId, registrationId } = request.params
    const payload = request.payload
    const { fromStatus, toStatus } = payload

    // The created -> approved arm of the payload schema requires both grant
    // fields; the other arms forbid them.
    const grant = 'registrationNumber' in payload ? payload : undefined

    const initial =
      await organisationAdministrationRepository.findById(organisationId)

    const registration = initial.registrations.find(
      (reg) => reg.id === registrationId
    )
    if (!registration) {
      throw Boom.notFound(`Registration with id ${registrationId} not found`)
    }

    if (registration.status !== fromStatus) {
      throw Boom.badData(
        `Cannot transition registration from ${fromStatus}: its status is ${registration.status}`
      )
    }

    // Route-level check is required, not belt-and-braces: the repository's
    // assertAndHandleItemStateTransition skips validation when the status is
    // unchanged, so a same-status replace() would otherwise be a silent
    // no-op instead of the required 422.
    assertRegistrationStatusTransitionValid(fromStatus, toStatus)

    if (grant) {
      // The schema refuses this date too, but its message names a field path
      // and index, which means nothing to whoever reads it.
      if (utcYearOf(grant.validFrom) < MIN_YEAR) {
        throw Boom.badData(
          `The date the registration is valid from must be in ${MIN_YEAR} or later`
        )
      }

      // Granting issues the registration number, which must not already be
      // in use by any registration in any organisation, whatever its status.
      // The unique index on registrations.registrationNumber also blocks
      // concurrent grants of the same number; this check gives the clear 422.
      const inUse =
        await registrationAccreditationAdminRepository.isRegistrationNumberInUse(
          grant.registrationNumber
        )
      if (inUse) {
        throw Boom.badData(
          `Registration number ${grant.registrationNumber} is already in use`
        )
      }
    }

    const grantFields = grant
      ? {
          registrationNumber: grant.registrationNumber,
          validFrom: grant.validFrom
        }
      : {}

    const { id, version, ...orgFields } = initial

    /** @type {OrganisationReplacement} */
    const updates = {
      ...orgFields,
      registrations: initial.registrations.map((reg) =>
        reg.id === registrationId
          ? // The transition assert above guarantees the requested status is
            // reachable from the current one, so the result is a valid item.
            /** @type {typeof reg} */ ({
              ...reg,
              status: toStatus,
              ...grantFields
            })
          : reg
      )
    }

    const updated = await organisationAdministrationRepository.replace(
      id,
      version,
      updates
    )
    await auditOrganisationUpdate(request, id, initial, updated, {
      registrationNumber:
        grant?.registrationNumber ?? registration.registrationNumber
    })

    return h.response({ status: toStatus }).code(StatusCodes.OK)
  }
}
