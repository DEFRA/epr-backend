import { beforeEach, describe, expect } from 'vitest'
import { insertReadable } from './insert-readable.js'

/** @import { OrganisationBuilders } from './test-data.js' */

export const testInsertBehaviour = (it) => {
  describe('insert', () => {
    let repository
    /** @type {OrganisationBuilders['buildOrganisation']} */
    let buildOrganisation

    beforeEach(
      async (
        /** @type {{ organisationsRepository: import("../port.js").OrganisationsRepositoryFactory, organisationBuilders: OrganisationBuilders }} */ {
          organisationsRepository,
          organisationBuilders
        }
      ) => {
        repository = await organisationsRepository()
        buildOrganisation = organisationBuilders.buildOrganisation
      }
    )

    describe('basic behaviour', () => {
      it('inserts an organisation without error', async () => {
        const orgData = buildOrganisation()

        await insertReadable(repository, orgData)

        const result = await repository.findById(orgData.id)

        const { statusHistory: _orgStatusHistory, ...orgWithoutStatusHistory } =
          orgData

        const expectedData = {
          ...orgWithoutStatusHistory,
          registrations: orgData.registrations.map((reg) => {
            const { statusHistory: _, ...regWithoutStatusHistory } = reg
            return {
              ...regWithoutStatusHistory
            }
          }),
          accreditations: orgData.accreditations.map((acc) => {
            const { statusHistory: _, ...accWithoutStatusHistory } = acc
            return {
              ...accWithoutStatusHistory
            }
          }),
          users: []
        }

        expect(result).toMatchObject(expectedData)

        expect(result.statusHistory).toBeDefined()
        expect(result.statusHistory).toHaveLength(1)
        expect(result.statusHistory[0].status).toBe('created')
        expect(result.statusHistory[0].updatedAt).toBeInstanceOf(Date)

        result.registrations.forEach((reg) => {
          expect(reg.statusHistory).toBeDefined()
          expect(reg.statusHistory).toHaveLength(1)
          expect(reg.statusHistory[0].status).toBe('created')
          expect(reg.statusHistory[0].updatedAt).toBeInstanceOf(Date)
          expect(reg.validFrom).toBeNull()
          expect(reg.registrationNumber).toBeNull()
        })

        result.accreditations.forEach((acc) => {
          expect(acc.statusHistory).toBeDefined()
          expect(acc.statusHistory).toHaveLength(1)
          expect(acc.statusHistory[0].status).toBe('created')
          expect(acc.statusHistory[0].updatedAt).toBeInstanceOf(Date)
          expect(acc.validFrom).toBeNull()
          expect(acc.validTo).toBeNull()
          expect(acc.accreditationNumber).toBeNull()
        })
      })

      it('throws conflict error with clean message when inserting duplicate ID', async () => {
        const organisation = buildOrganisation()

        await insertReadable(repository, organisation)

        await expect(
          insertReadable(repository, organisation)
        ).rejects.toMatchObject({
          isBoom: true,
          output: {
            statusCode: 409,
            payload: {
              message: `Organisation with ${organisation.id} already exists`
            }
          }
        })
      })

      it('refuses an organisation whose number another organisation holds', async () => {
        const first = buildOrganisation()
        await insertReadable(repository, first)

        const second = buildOrganisation({
          organisationNumber: first.organisationNumber
        })

        await expect(insertReadable(repository, second)).rejects.toMatchObject({
          isBoom: true,
          output: {
            statusCode: 409,
            payload: {
              message: `Duplicate key conflict inserting organisation ${second.id} (orgId)`
            }
          }
        })
      })
    })

    describe('validation', () => {
      describe('required fields', () => {
        it('rejects insert with missing id', async () => {
          const orgWithoutId = buildOrganisation({ id: undefined })
          await expect(
            insertReadable(repository, orgWithoutId)
          ).rejects.toThrow('Invalid organisation data: id: id is required')
        })

        it('rejects insert with missing organisation number', async () => {
          const orgWithoutNumber = buildOrganisation({
            organisationNumber: undefined
          })
          await expect(
            insertReadable(repository, orgWithoutNumber)
          ).rejects.toThrow(
            'Invalid organisation data: orgId: "orgId" is required'
          )
        })

        it('rejects insert with missing wasteProcessingTypes', async () => {
          const orgWithoutWaste = buildOrganisation({
            wasteProcessingTypes: undefined
          })
          await expect(
            insertReadable(repository, orgWithoutWaste)
          ).rejects.toThrow(
            'Invalid organisation data: wasteProcessingTypes: "wasteProcessingTypes" is required'
          )
        })

        it('rejects insert with missing submitterContactDetails', async () => {
          const orgWithoutContact = buildOrganisation({
            submitterContactDetails: undefined
          })
          await expect(
            insertReadable(repository, orgWithoutContact)
          ).rejects.toThrow(
            'Invalid organisation data: submitterContactDetails: "submitterContactDetails" is required'
          )
        })

        it('rejects insert with missing formSubmission', async () => {
          const orgWithoutTime = buildOrganisation({
            formSubmission: undefined
          })
          await expect(
            insertReadable(repository, orgWithoutTime)
          ).rejects.toThrow(
            'Invalid organisation data: formSubmission: "formSubmission" is required'
          )
        })

        it('rejects insert with missing submittedToRegulator', async () => {
          const orgWithoutRegulator = buildOrganisation({
            submittedToRegulator: undefined
          })
          await expect(
            insertReadable(repository, orgWithoutRegulator)
          ).rejects.toThrow(
            'Invalid organisation data: submittedToRegulator: "submittedToRegulator" is required'
          )
        })
      })

      describe('field validation', () => {
        it('rejects insert with invalid ObjectId', async () => {
          const orgWithInvalidId = buildOrganisation({ id: 'not-an-objectid' })
          await expect(
            insertReadable(repository, orgWithInvalidId)
          ).rejects.toThrow(
            'Invalid organisation data: id: id must be a valid MongoDB ObjectId'
          )
        })

        it('rejects insert with empty wasteProcessingTypes array', async () => {
          const orgWithEmptyArray = buildOrganisation({
            wasteProcessingTypes: []
          })
          await expect(
            insertReadable(repository, orgWithEmptyArray)
          ).rejects.toThrow(
            'Invalid organisation data: wasteProcessingTypes: At least one waste processing type is required'
          )
        })

        it('does not leak PII data in error messages', async () => {
          const orgWithInvalidData = buildOrganisation({
            submitterContactDetails: {
              fullName: 'John Doe',
              email: 'john.doe', // Invalid email format
              phone: '123456789',
              title: 'Manager'
            }
          })

          // Verify error message contains only field path and error type, not actual PII values
          await expect(
            insertReadable(repository, orgWithInvalidData)
          ).rejects.toThrow(
            /Invalid organisation data: submitterContactDetails\.email:.*must be a valid email/
          )
        })
      })

      describe('field handling', () => {
        it('strips unknown fields from insert', async () => {
          const orgWithUnknownFields = buildOrganisation({
            anotherBadField: 'field value1'
          })

          await insertReadable(repository, orgWithUnknownFields)
          const result = await repository.findById(orgWithUnknownFields.id)

          expect(result.hackerField).toBeUndefined()
          expect(result.anotherBadField).toBeUndefined()
        })

        it('allows optional fields to be omitted', async () => {
          const minimalOrg = buildOrganisation({
            businessType: undefined
          })

          await insertReadable(repository, minimalOrg)
          const result = await repository.findById(minimalOrg.id)

          expect(result).toBeTruthy()
          expect(result.organisationNumber).toBe(minimalOrg.organisationNumber)
        })

        it('defaults registrations and accreditations to empty arrays when not provided', async () => {
          const orgData = buildOrganisation({
            registrations: undefined,
            accreditations: undefined
          })

          await insertReadable(repository, orgData)
          const result = await repository.findById(orgData.id)

          expect(result).toBeTruthy()
          expect(result.registrations).toEqual([])
          expect(result.accreditations).toEqual([])
        })
      })
    })
  })
}
