import { beforeEach, describe, expect } from 'vitest'
import { prepareOrgUpdate } from './test-data.js'
import { insertReadable } from './insert-readable.js'

/** @import { OrganisationBuilders } from './test-data.js' */

export const testRegistrationNumberUniquenessBehaviour = (it) => {
  describe('registration number uniqueness', () => {
    let repository
    /** @type {OrganisationBuilders['buildOrganisation']} */
    let buildOrganisation

    beforeEach(
      async (
        /** @type {{ organisationsRepository: import('../port.js').OrganisationsRepositoryFactory, organisationBuilders: OrganisationBuilders }} */ {
          organisationsRepository,
          organisationBuilders
        }
      ) => {
        repository = await organisationsRepository()
        buildOrganisation = organisationBuilders.buildOrganisation
      }
    )

    /** @param {Array<string | null>} registrationNumbers - given to the organisation's registrations in order; the rest stay unnumbered */
    const organisationWithNumbers = (...registrationNumbers) => {
      const organisation = buildOrganisation()
      return {
        ...organisation,
        registrations: organisation.registrations.map(
          (registration, index) => ({
            ...registration,
            registrationNumber: registrationNumbers[index] ?? null
          })
        )
      }
    }

    it('accepts any number of unnumbered registrations across organisations', async () => {
      const first = organisationWithNumbers()
      const second = organisationWithNumbers()

      await insertReadable(repository, first)
      await insertReadable(repository, second)

      const result = await repository.findById(second.id)
      expect(result.registrations[0].registrationNumber).toBeNull()
    })

    it('accepts organisations that each hold numbered and unnumbered registrations', async () => {
      const first = organisationWithNumbers('REG100006', null)
      const second = organisationWithNumbers('REG100007', null)

      await insertReadable(repository, first)
      await insertReadable(repository, second)

      const result = await repository.findById(second.id)
      expect(result.registrations[0].registrationNumber).toBe('REG100007')
      expect(result.registrations[1].registrationNumber).toBeNull()
    })

    /** @param {string} number */
    const refusalHeldElsewhere = (number) => ({
      isBoom: true,
      output: {
        statusCode: 409,
        payload: {
          message: `Registration number ${number} is already held by another organisation`
        }
      }
    })

    it('refuses to insert an organisation whose registration number another organisation holds', async () => {
      await insertReadable(repository, organisationWithNumbers('REG100001'))

      await expect(
        insertReadable(repository, organisationWithNumbers('REG100001'))
      ).rejects.toMatchObject(refusalHeldElsewhere('REG100001'))
    })

    it('refuses to insert a number another organisation holds in another spelling', async () => {
      await insertReadable(repository, organisationWithNumbers('REG100008'))

      await expect(
        insertReadable(repository, organisationWithNumbers(' reg100008 '))
      ).rejects.toMatchObject(refusalHeldElsewhere('REG100008'))
    })

    it('refuses to give a registration a number another organisation holds', async () => {
      await insertReadable(repository, organisationWithNumbers('REG100002'))
      const second = organisationWithNumbers()
      await insertReadable(repository, second)
      const inserted = await repository.findById(second.id)

      await expect(
        repository.replace(
          second.id,
          1,
          prepareOrgUpdate(inserted, {
            registrations: [
              {
                ...inserted.registrations[0],
                registrationNumber: ' reg100002 '
              }
            ]
          })
        )
      ).rejects.toMatchObject(refusalHeldElsewhere('REG100002'))
    })

    it('refuses an organisation holding the same registration number twice', async () => {
      await expect(
        insertReadable(
          repository,
          organisationWithNumbers('REG100003', 'REG100003')
        )
      ).rejects.toThrow(
        /Invalid organisation data: registrations\.1: .*duplicate value/
      )
    })

    it('refuses to give a second registration in the organisation a number the first holds', async () => {
      const organisation = organisationWithNumbers('REG100004', null)
      await insertReadable(repository, organisation)
      const inserted = await repository.findById(organisation.id)

      await expect(
        repository.replace(
          organisation.id,
          1,
          prepareOrgUpdate(inserted, {
            registrations: [
              {
                ...inserted.registrations[1],
                registrationNumber: 'REG100004'
              }
            ]
          })
        )
      ).rejects.toThrow(
        /Invalid organisation data: registrations\.1: .*duplicate value/
      )
    })

    it('lets an organisation be saved again with the numbers it already holds', async () => {
      const organisation = organisationWithNumbers('REG100005', null)
      await insertReadable(repository, organisation)
      const inserted = await repository.findById(organisation.id)

      await repository.replace(
        organisation.id,
        1,
        prepareOrgUpdate(inserted, { wasteProcessingTypes: ['reprocessor'] })
      )

      const result = await repository.findById(organisation.id, 2)
      expect(result.registrations[0].registrationNumber).toBe('REG100005')
      expect(result.registrations[1].registrationNumber).toBeNull()
    })

    it('accepts several unnumbered registrations in one organisation', async () => {
      const organisation = organisationWithNumbers()
      await insertReadable(repository, organisation)

      const result = await repository.findById(organisation.id)
      expect(
        result.registrations.map(({ registrationNumber }) => registrationNumber)
      ).toEqual(result.registrations.map(() => null))
    })

    describe('canonical form', () => {
      it('stores an inserted number trimmed and upper-case', async () => {
        const organisation = organisationWithNumbers(' reg100020 ', null)
        await insertReadable(repository, organisation)

        const result = await repository.findById(organisation.id)
        expect(result.registrations[0].registrationNumber).toBe('REG100020')
      })

      it('stores a replaced number trimmed and upper-case', async () => {
        const organisation = organisationWithNumbers('REG100021', null)
        await insertReadable(repository, organisation)
        const inserted = await repository.findById(organisation.id)

        await repository.replace(
          organisation.id,
          1,
          prepareOrgUpdate(inserted, {
            registrations: [
              { ...inserted.registrations[0], registrationNumber: ' reg100022' }
            ]
          })
        )

        const result = await repository.findById(organisation.id, 2)
        expect(result.registrations[0].registrationNumber).toBe('REG100022')
      })

      it('refuses an insert whose numbers differ only in case or spacing', async () => {
        await expect(
          insertReadable(
            repository,
            organisationWithNumbers('REG100023', ' reg100023')
          )
        ).rejects.toThrow(
          /Invalid organisation data: registrations\.1: .*duplicate value/
        )
      })

      it('refuses a replace whose numbers differ only in case or spacing', async () => {
        const organisation = organisationWithNumbers('REG100024', null)
        await insertReadable(repository, organisation)
        const inserted = await repository.findById(organisation.id)

        await expect(
          repository.replace(
            organisation.id,
            1,
            prepareOrgUpdate(inserted, {
              registrations: [
                {
                  ...inserted.registrations[1],
                  registrationNumber: 'reg100024 '
                }
              ]
            })
          )
        ).rejects.toThrow(
          /Invalid organisation data: registrations\.1: .*duplicate value/
        )
      })
    })
  })
}
