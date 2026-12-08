import { beforeEach, describe, expect } from 'vitest'
import { seedOrganisations } from '#repositories/organisations/contract/seed-organisations.js'
import { buildRegistration } from '#repositories/organisations/contract/test-data.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'

/** @import { OrganisationBuilders } from '#repositories/organisations/contract/test-data.js' */

/** @import { OrganisationsRepository } from '#repositories/organisations/port.js' */
/** @import { RegistrationAccreditationAdminRepository } from './port.js' */

export const testIsRegistrationNumberInUseBehaviour = (it) => {
  describe('isRegistrationNumberInUse', () => {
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

    it('is false when no registration holds the number', async () => {
      const org = buildOrganisation()
      await seedOrganisations(repository, org)

      const result = await repository.isRegistrationNumberInUse(
        toRegistrationNumber('REG000000')
      )

      expect(result).toBe(false)
    })

    it('is true when an organisation holds a registration with the number', async () => {
      const registration = buildRegistration({
        registrationNumber: 'REG777777'
      })
      const org = buildOrganisation({ registrations: [registration] })
      const otherOrg = buildOrganisation()
      await seedOrganisations(repository, org, otherOrg)

      const result = await repository.isRegistrationNumberInUse(
        toRegistrationNumber('REG777777')
      )

      expect(result).toBe(true)
    })

    it('is true regardless of which registration on the organisation holds the number', async () => {
      const first = buildRegistration()
      const second = buildRegistration({ registrationNumber: 'REG888888' })
      const org = buildOrganisation({ registrations: [first, second] })
      await seedOrganisations(repository, org)

      const result = await repository.isRegistrationNumberInUse(
        toRegistrationNumber('REG888888')
      )

      expect(result).toBe(true)
    })
  })
}
