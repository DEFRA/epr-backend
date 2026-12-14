import Boom from '@hapi/boom'
import { logResponseViolation } from '#common/helpers/log-response-violation.js'
import { statusChangeResponseSchema } from './status-history-response.schema.js'
import { SCOPES } from '#common/helpers/auth/constants.js'
import { StatusCodes } from 'http-status-codes'
import { auditOrganisationUpdate } from '#root/auditing/organisations.js'
import {
  ACCREDITATION_STATUS,
  REGISTRATION_STATUS
} from '#domain/organisations/model.js'
import { assertAccreditationStatusTransitionValid } from '#domain/organisations/status.js'
import { STORED_ACCREDITATION_YEAR } from '#repositories/organisations/schema/accreditation.js'
import { utcYearOf } from '#common/helpers/dates/year.js'
import { accreditationStatusHistoryPayloadSchema } from './accreditation-status-history.schema.js'

/** @typedef {import('#repositories/organisations/administration-port.js').OrganisationAdministrationRepository} OrganisationAdministrationRepository */
/** @typedef {import('../repository/port.js').RegistrationAccreditationAdminRepository} RegistrationAccreditationAdminRepository */
/** @typedef {import('#repositories/organisations/administration-port.js').OrganisationReplacement} OrganisationReplacement */
/** @typedef {import('#system-logs/index.js').SystemLogsRepository} SystemLogsRepository */
/** @typedef {import('#domain/organisations/model.js').StoredAccreditationStatus} StoredAccreditationStatus */
/** @import { AccreditationNumber } from '#domain/organisations/numbers.js' */
/** @import { Organisation } from '#domain/organisations/model.js' */

export const accreditationStatusHistoryPath =
  '/v1/organisations/{organisationId}/registrations/{registrationId}/accreditations/{accreditationId}/status-history'

/** @type {ReadonlyArray<['validFrom' | 'validTo', string]>} */
const GRANT_DATE_LABELS = [
  ['validFrom', 'valid from'],
  ['validTo', 'valid to']
]

/**
 * Grant-only validations. Granting sets the whole validity window from the
 * supplied dates, so reject a date outside the one year REEX stores
 * accreditations for, with a message a caller can show as it is, and a window
 * that would be inverted.
 * Granting also issues the accreditation number, which must not already be in
 * use by any accreditation in any organisation, whatever its status. The
 * unique index on accreditations.accreditationNumber also blocks concurrent
 * grants of the same number; this check gives the clear 422.
 * @param {RegistrationAccreditationAdminRepository} registrationAccreditationAdminRepository
 * @param {{ validFrom: string, validTo: string, accreditationNumber: AccreditationNumber }} grant
 * @returns {Promise<void>}
 */
const assertGrantAllowed = async (
  registrationAccreditationAdminRepository,
  grant
) => {
  for (const [field, label] of GRANT_DATE_LABELS) {
    if (utcYearOf(grant[field]) !== STORED_ACCREDITATION_YEAR) {
      throw Boom.badData(
        `The date the accreditation is ${label} must be in ${STORED_ACCREDITATION_YEAR}`
      )
    }
  }

  if (new Date(grant.validFrom) > new Date(grant.validTo)) {
    throw Boom.badData(
      `Cannot grant accreditation: validFrom ${grant.validFrom} is after validTo ${grant.validTo}`
    )
  }

  const inUse =
    await registrationAccreditationAdminRepository.isAccreditationNumberInUse(
      grant.accreditationNumber
    )
  if (inUse) {
    throw Boom.badData(
      `Accreditation number ${grant.accreditationNumber} is already in use`
    )
  }
}

/**
 * Finds the accreditation and the registration it belongs to. Throws 404 when
 * either is missing or the registration is linked to another accreditation.
 * @param {Organisation} organisation
 * @param {string} registrationId
 * @param {string} accreditationId
 */
const findAccreditationOnRegistration = (
  organisation,
  registrationId,
  accreditationId
) => {
  const accreditation = organisation.accreditations.find(
    (acc) => acc.id === accreditationId
  )
  if (!accreditation) {
    throw Boom.notFound(`Accreditation with id ${accreditationId} not found`)
  }

  const registration = organisation.registrations.find(
    (reg) => reg.id === registrationId
  )
  if (registration?.accreditationId !== accreditationId) {
    throw Boom.notFound(
      `Accreditation with id ${accreditationId} not found on registration ${registrationId}`
    )
  }

  return { accreditation, registration }
}

export const accreditationStatusHistory = {
  method: 'POST',
  path: accreditationStatusHistoryPath,
  options: {
    auth: {
      scope: [SCOPES.adminWrite]
    },
    tags: ['api', 'admin'],
    validate: {
      payload: accreditationStatusHistoryPayloadSchema
    },
    response: {
      status: { [StatusCodes.OK]: statusChangeResponseSchema },
      failAction: logResponseViolation
    }
  },

  /**
   * @param {import('#common/hapi-types.js').HapiRequest<
   *    { fromStatus: StoredAccreditationStatus, toStatus: StoredAccreditationStatus } |
   *    {
   *      fromStatus: StoredAccreditationStatus,
   *      toStatus: StoredAccreditationStatus,
   *      validFrom: string,
   *      validTo: string,
   *      accreditationNumber: AccreditationNumber
   *    }
   * > & {
   *    organisationAdministrationRepository: OrganisationAdministrationRepository,
   *    registrationAccreditationAdminRepository: RegistrationAccreditationAdminRepository,
   *    systemLogsRepository: SystemLogsRepository,
   *    params: { organisationId: string, registrationId: string, accreditationId: string }
   * }} request
   * @param {import('@hapi/hapi').ResponseToolkit} h
   * @returns {Promise<import('@hapi/hapi').ResponseObject>}
   */
  handler: async (request, h) => {
    const {
      organisationAdministrationRepository,
      registrationAccreditationAdminRepository
    } = request
    const { organisationId, registrationId, accreditationId } = request.params
    const payload = request.payload
    const { fromStatus, toStatus } = payload

    // The created -> approved arm of the payload schema requires both grant
    // fields; the other arms forbid them.
    const grant = 'accreditationNumber' in payload ? payload : undefined

    const initial =
      await organisationAdministrationRepository.findById(organisationId)

    const { accreditation, registration } = findAccreditationOnRegistration(
      initial,
      registrationId,
      accreditationId
    )

    if (accreditation.status !== fromStatus) {
      throw Boom.badData(
        `Cannot transition accreditation from ${fromStatus}: its status is ${accreditation.status}`
      )
    }

    // Both to-approved arms (grant and reinstate) require the linked
    // registration to be approved (PAE-1800). Without this a cancelled
    // registration's cascade-cancelled accreditation could be "reinstated":
    // the repository cascade would hold it at cancelled while the endpoint
    // returned 200 — this guard makes the rejection explicit. Granting gets
    // the same clear message instead of validateApprovals' generic one.
    if (
      toStatus === ACCREDITATION_STATUS.APPROVED &&
      registration.status !== REGISTRATION_STATUS.APPROVED
    ) {
      throw Boom.badData(
        `Cannot transition accreditation to approved: its registration is ${registration.status}`
      )
    }

    // Route-level check is required, not belt-and-braces: the repository's
    // assertAndHandleItemStateTransition skips validation when the status is
    // unchanged, so suspended -> suspended via replace() would otherwise be a
    // silent no-op instead of the required 422.
    assertAccreditationStatusTransitionValid(fromStatus, toStatus)

    if (grant) {
      await assertGrantAllowed(registrationAccreditationAdminRepository, grant)
    }

    const grantFields = grant
      ? {
          accreditationNumber: grant.accreditationNumber,
          validFrom: grant.validFrom,
          validTo: grant.validTo
        }
      : {}

    const { id, version, ...orgFields } = initial

    /** @type {OrganisationReplacement} */
    const updates = {
      ...orgFields,
      accreditations: initial.accreditations.map((acc) =>
        acc.id === accreditationId
          ? // The transition assert above guarantees the requested status is
            // reachable from the current one, so the result is a valid item.
            /** @type {typeof acc} */ ({
              ...acc,
              status: toStatus,
              ...grantFields
            })
          : acc
      )
    }

    const updated = await organisationAdministrationRepository.replace(
      id,
      version,
      updates
    )
    await auditOrganisationUpdate(request, id, initial, updated, {
      registrationNumber: registration.registrationNumber,
      accreditationNumber:
        grant?.accreditationNumber ?? accreditation.accreditationNumber
    })

    return h.response({ status: toStatus }).code(StatusCodes.OK)
  }
}
