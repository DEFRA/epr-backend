import { toYear } from '#common/helpers/dates/year.js'
import { describe, beforeEach, expect } from 'vitest'
import {
  toOrganisationNumber,
  toRegistrationNumber,
  toAccreditationNumber
} from '#domain/organisations/numbers.js'
import { buildPrn, buildDraftPrn } from './test-data.js'

export const testCreateBehaviour = (it) => {
  describe('create', () => {
    let repository
    /** @type {{ settled: () => Promise<void> }} */
    let laggingStores

    beforeEach(
      async (
        /** @type {{ prnRepository: import('../port.js').PackagingRecyclingNotesRepository, laggingStores: { settled: () => Promise<void> } }} */ {
          prnRepository,
          laggingStores: testLaggingStores
        }
      ) => {
        repository = prnRepository
        laggingStores = testLaggingStores
      }
    )

    describe('basic behaviour', () => {
      it('creates a PRN and returns it with an id', async () => {
        const prnInput = buildDraftPrn()

        const result = await repository.create(prnInput)

        expect(result.id).toBeDefined()
        expect(typeof result.id).toBe('string')
        expect(result.id.length).toBeGreaterThan(0)
      })

      it('returns the PRN without the database _id', async () => {
        const result = await repository.create(buildDraftPrn())

        expect(result).not.toHaveProperty('_id')
      })

      it('stores the PRN so it can be retrieved', async () => {
        const prnInput = buildDraftPrn({
          organisation: { name: 'Test Org' },
          tonnage: 250.75,
          accreditation: {
            accreditationNumber: toAccreditationNumber('ACC-G1'),
            accreditationYear: toYear(2026),
            material: 'glass',
            submittedToRegulator: 'ea',
            glassRecyclingProcess: 'glass_re_melt',
            siteAddress: { line1: '1 Test St', postcode: 'SW1A 1AA' }
          }
        })

        const created = await repository.create(prnInput)
        await laggingStores.settled()
        const found = await repository.findById(created.id)

        expect(found).toBeTruthy()
        expect(found.organisation.name).toBe('Test Org')
        expect(found.tonnage).toBe(250.75)
        expect(found.accreditation.material).toBe('glass')
      })

      it('preserves all fields when creating', async () => {
        const now = new Date()
        const prnInput = buildPrn({
          organisation: {
            organisationNumber: toOrganisationNumber('500123'),
            name: 'Preserve Org',
            tradingName: 'Preserve Trading'
          },
          registration: {
            registrationNumber: toRegistrationNumber('R25SR500010912PL')
          },
          accreditation: {
            accreditationNumber: toAccreditationNumber('ACC-PRESERVE'),
            accreditationYear: toYear(2026),
            material: 'paper',
            submittedToRegulator: 'nrw'
          },
          obligationYear: toYear(2027),
          issuedToOrganisation: {
            id: 'recipient-preserve-test',
            name: 'Recipient Org',
            tradingName: 'Recipient Trading'
          },
          tonnage: 500,
          isExport: true,
          notes: 'Test notes for contract',
          createdBy: { id: 'user-contract-test', name: 'Contract User' },
          createdAt: now,
          updatedAt: now
        })

        const created = await repository.create(prnInput)
        await laggingStores.settled()
        const found = await repository.findById(created.id)

        expect(found.organisation).toStrictEqual({
          organisationNumber: '500123',
          name: 'Preserve Org',
          tradingName: 'Preserve Trading'
        })
        expect(found.registration).toStrictEqual({
          registrationNumber: 'R25SR500010912PL'
        })
        expect(found.accreditation).toStrictEqual({
          accreditationNumber: 'ACC-PRESERVE',
          accreditationYear: toYear(2026),
          material: 'paper',
          submittedToRegulator: 'nrw'
        })
        expect(found.obligationYear).toBe(2027)
        expect(found.issuedToOrganisation).toStrictEqual({
          id: 'recipient-preserve-test',
          name: 'Recipient Org',
          tradingName: 'Recipient Trading'
        })
        expect(found.tonnage).toBe(500)
        expect(found.isExport).toBe(true)
        expect(found.notes).toBe('Test notes for contract')
        expect(found.createdBy).toStrictEqual({
          id: 'user-contract-test',
          name: 'Contract User'
        })
      })

      it('preserves status history when creating', async () => {
        const prnInput = buildDraftPrn()

        const created = await repository.create(prnInput)
        await laggingStores.settled()
        const found = await repository.findById(created.id)

        expect(found.status.currentStatus).toBe('draft')
        expect(found.status.history).toHaveLength(1)
        expect(found.status.history[0].status).toBe('draft')
      })

      it('preserves the provided currentStatusAt value', async () => {
        const prnInput = buildDraftPrn()

        const created = await repository.create(prnInput)

        expect(new Date(created.status.currentStatusAt).getTime()).toBe(
          prnInput.status.currentStatusAt.getTime()
        )
      })

      it('generates unique ids for each created PRN', async () => {
        const prn1 = await repository.create(buildDraftPrn())
        const prn2 = await repository.create(buildDraftPrn())

        expect(prn1.id).not.toBe(prn2.id)
      })

      it('preserves isDecemberWaste when creating', async () => {
        const prnInput = buildDraftPrn({ isDecemberWaste: true })

        const created = await repository.create(prnInput)
        await laggingStores.settled()
        const found = await repository.findById(created.id)

        expect(created.isDecemberWaste).toBe(true)
        expect(found.isDecemberWaste).toBe(true)
      })
    })

    describe('optional fields', () => {
      it('allows notes to be undefined', async () => {
        const prnInput = buildDraftPrn()
        delete prnInput.notes

        const created = await repository.create(prnInput)
        await laggingStores.settled()
        const found = await repository.findById(created.id)

        expect(found.notes).toBeUndefined()
      })

      it('allows prnNumber to be undefined initially', async () => {
        const prnInput = buildDraftPrn()

        const created = await repository.create(prnInput)
        await laggingStores.settled()
        const found = await repository.findById(created.id)

        expect(found.prnNumber).toBeUndefined()
      })
    })
  })
}
