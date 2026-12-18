/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

export const testFindAllInLedgerBehaviour = (it) => {
  describe('findAllInLedger', () => {
    let repository
    /** @type {{ settled: () => Promise<void> }} */
    let laggingStores

    beforeEach(
      async (
        /** @type {LedgerContractContext} */ {
          ledgerRepository,
          laggingStores: testLaggingStores
        }
      ) => {
        repository = await ledgerRepository()
        laggingStores = testLaggingStores
      }
    )

    it('returns no events at version 0 when the ledger is empty', async () => {
      const result = await repository.findAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-empty',
          accreditationNumber: 'ACC-empty'
        })
      )
      expect(result).toEqual({ version: 0, value: [] })
    })

    it('returns all events ordered by number ascending', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-all',
          accreditationNumber: 'ACC-all',
          number: 1,
          closingBalance: { amount: 10, availableAmount: 10 }
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-all',
          accreditationNumber: 'ACC-all',
          number: 2,
          closingBalance: { amount: 20, availableAmount: 18 }
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-all',
          accreditationNumber: 'ACC-all',
          number: 3,
          closingBalance: { amount: 30, availableAmount: 25 }
        })
      ])

      const { value: result } = await repository.findAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-all',
          accreditationNumber: 'ACC-all'
        })
      )

      expect(result).toHaveLength(3)
      expect(result[0].number).toBe(1)
      expect(result[1].number).toBe(2)
      expect(result[2].number).toBe(3)
    })

    it('does not return events from a different ledgerId', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-a',
          accreditationNumber: 'ACC-a',
          number: 1
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-b',
          accreditationNumber: 'ACC-b',
          number: 1
        })
      ])

      const { value: result } = await repository.findAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-a',
          accreditationNumber: 'ACC-a'
        })
      )

      expect(result).toHaveLength(1)
      expect(result[0].registrationNumber).toBe('REG-a')
      expect(result[0].accreditationNumber).toBe('ACC-a')
    })

    it('reads the ledger a registration holds with no accreditation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-registered-only',
          accreditationNumber: null,
          number: 1
        })
      ])

      const { value: result } = await repository.findAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-registered-only',
          accreditationNumber: null
        })
      )

      expect(result).toHaveLength(1)
      expect(result[0].accreditationNumber).toBeNull()
    })

    it('does not read an accreditation of the registration whose unaccredited ledger it names', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-both',
          accreditationNumber: 'ACC-both',
          number: 1
        })
      ])

      const { value: result } = await repository.findAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-both',
          accreditationNumber: null
        })
      )

      expect(result).toEqual([])
    })

    it('does not read a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-owned',
          accreditationNumber: 'ACC-owned',
          number: 1
        })
      ])

      const { value: result } = await repository.findAllInLedger(
        buildLedgerId({
          organisationNumber: anotherOrganisationNumber(),
          registrationNumber: 'REG-owned',
          accreditationNumber: 'ACC-owned'
        })
      )

      expect(result).toEqual([])
    })
  })
}
