import { beforeEach, describe, expect } from 'vitest'
import { insertReadable } from '#repositories/organisations/contract/insert-readable.js'
import { buildAccreditation } from '#repositories/organisations/contract/test-data.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'

/** @import { OrganisationBuilders } from '#repositories/organisations/contract/test-data.js' */

/** @import { OrganisationsRepository } from '#repositories/organisations/port.js' */
/** @import { RegistrationAccreditationAdminRepository } from './port.js' */

export const testIsAccreditationNumberInUseBehaviour = (it) => {
  describe('isAccreditationNumberInUse', () => {
    /** @type {OrganisationsRepository & RegistrationAccreditationAdminRepository} */
    let repository
    /** @type {OrganisationBuilders['buildOrganisation']} */
    let buildOrganisation

    beforeEach(
      async (
        /** @type {{ organisationsRepository: () => OrganisationsRepository & RegistrationAccreditationAdminRepository, organisationBuilders: OrganisationBuilders }} */ {
          organisationsRepository,
          organisationBuilders
        }
      ) => {
        repository = await organisationsRepository()
        buildOrganisation = organisationBuilders.buildOrganisation
      }
    )

    it('is false when no accreditation holds the number', async () => {
      const org = buildOrganisation()
      await insertReadable(repository, org)

      const result = await repository.isAccreditationNumberInUse(
        toAccreditationNumber('ACC000000')
      )

      expect(result).toBe(false)
    })

    it('is true when an organisation holds an accreditation with the number', async () => {
      const accreditation = buildAccreditation({
        accreditationNumber: toAccreditationNumber('ACC777777')
      })
      const org = buildOrganisation({ accreditations: [accreditation] })
      const otherOrg = buildOrganisation()
      await Promise.all(
        [org, otherOrg].map((o) => insertReadable(repository, o))
      )

      const result = await repository.isAccreditationNumberInUse(
        toAccreditationNumber('ACC777777')
      )

      expect(result).toBe(true)
    })

    it('is true regardless of which accreditation on the organisation holds the number', async () => {
      const first = buildAccreditation()
      const second = buildAccreditation({
        accreditationNumber: toAccreditationNumber('ACC888888')
      })
      const org = buildOrganisation({ accreditations: [first, second] })
      await insertReadable(repository, org)

      const result = await repository.isAccreditationNumberInUse(
        toAccreditationNumber('ACC888888')
      )

      expect(result).toBe(true)
    })
  })
}
