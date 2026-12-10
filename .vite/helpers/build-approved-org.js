import {
  ACCREDITATION_STATUS,
  ORGANISATION_STATUS,
  REGISTRATION_STATUS,
  REPROCESSING_TYPE
} from '#domain/organisations/model.js'
import {
  prepareOrgUpdate,
  getValidDateRange
} from '#repositories/organisations/contract/test-data.js'

/** @import { Organisation } from '#domain/organisations/model.js' */
/** @import { OrganisationAdministrationRepository } from '#repositories/organisations/administration-port.js' */
/** @import { RegistrationOther } from '#domain/organisations/registration.js' */
/** @import { OrganisationBuilders } from '#repositories/organisations/contract/test-data.js' */

/**
 * Waits until the organisation a builder wrote can be read, so the test body
 * reads it as usual. Resolves the organisation as written.
 *
 * @param {OrganisationAdministrationRepository} organisationAdministrationRepository
 * @param {Organisation} written
 * @returns {Promise<Organisation>}
 */
export const readableOnceWritten = async (
  organisationAdministrationRepository,
  written
) => {
  await organisationAdministrationRepository.findById(
    written.id,
    written.version
  )
  return written
}

/**
 * Approves organisations built by the caller's builders, so they draw numbers
 * from the same sequence as the caller's other organisations.
 *
 * @param {OrganisationBuilders} builders
 */
export const createApprovedOrgBuilder =
  ({ buildOrganisation }) =>
  /**
   * @param {OrganisationAdministrationRepository} organisationAdministrationRepository
   * @param {object} [overrides]
   * @param {{ VALID_FROM: string, VALID_TO: string }} [dateRange] - Accreditation/registration validity range (defaults to the whole of 2026)
   * @returns {Promise<Organisation>}
   */
  async (
    organisationAdministrationRepository,
    overrides,
    dateRange = getValidDateRange()
  ) => {
    const org = buildOrganisation(overrides)

    const insertedVersion =
      await organisationAdministrationRepository.insert(org)

    const { VALID_FROM, VALID_TO } = dateRange

    // Only approve the first accreditation (which is already linked to the first registration)
    const approvedAccreditations = [
      {
        ...org.accreditations[0],
        status: ACCREDITATION_STATUS.APPROVED,
        accreditationNumber:
          org.accreditations[0].accreditationNumber ||
          `ACC${org.organisationNumber}`,
        validFrom: VALID_FROM,
        reprocessingType: REPROCESSING_TYPE.INPUT,
        validTo: VALID_TO
      }
    ]

    const approvedRegistrations = [
      Object.assign({}, org.registrations[0], {
        status: REGISTRATION_STATUS.APPROVED,
        cbduNumber:
          /** @type {RegistrationOther} */ (org.registrations[0]).cbduNumber ||
          'CBDU123456',
        registrationNumber: `REG${org.organisationNumber}`,
        reprocessingType: REPROCESSING_TYPE.INPUT,
        validFrom: VALID_FROM,
        validTo: VALID_TO
      })
    ]

    return readableOnceWritten(
      organisationAdministrationRepository,
      await organisationAdministrationRepository.replace(
        org.id,
        insertedVersion,
        prepareOrgUpdate(org, {
          status: ORGANISATION_STATUS.APPROVED,
          accreditations: approvedAccreditations,
          registrations: approvedRegistrations
        })
      )
    )
  }
