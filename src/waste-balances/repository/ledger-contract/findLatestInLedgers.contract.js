/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

export const testFindLatestInLedgersBehaviour = (it) => {
  describe('findLatestInLedgers', () => {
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

    it('returns an empty array when no ledgers are named', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({ registrationNumber: 'REG-unnamed' })
      ])

      expect(await repository.findLatestInLedgers([])).toEqual([])
    })

    it('returns the head of every named ledger when it names more than fifty', async () => {
      const ledgerIds = Array.from({ length: 120 }, (_, index) =>
        buildLedgerId({ registrationNumber: `REG-many-${index}` })
      )
      await Promise.all(
        ledgerIds.map((ledgerId) =>
          repository.appendEvents([buildLedgerEvent({ ...ledgerId })])
        )
      )
      await laggingStores.settled()

      const result = await repository.findLatestInLedgers(ledgerIds)

      expect(result.map(({ ledgerId }) => ledgerId)).toEqual(
        expect.arrayContaining(ledgerIds)
      )
      expect(result).toHaveLength(ledgerIds.length)
    })

    it('returns the highest-numbered event of each named ledger', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-a',
          accreditationNumber: 'ACC-a',
          number: 1,
          closingBalance: { amount: 10, availableAmount: 10 }
        }),
        buildLedgerEvent({
          registrationNumber: 'REG-a',
          accreditationNumber: 'ACC-a',
          number: 2,
          closingBalance: { amount: 20, availableAmount: 15 }
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-b',
          accreditationNumber: 'ACC-b',
          number: 1,
          closingBalance: { amount: 30, availableAmount: 30 }
        })
      ])

      const result = await repository.findLatestInLedgers([
        buildLedgerId({
          registrationNumber: 'REG-a',
          accreditationNumber: 'ACC-a'
        }),
        buildLedgerId({
          registrationNumber: 'REG-b',
          accreditationNumber: 'ACC-b'
        })
      ])

      expect(result).toHaveLength(2)
      expect(result).toContainEqual({
        ledgerId: buildLedgerId({
          registrationNumber: 'REG-a',
          accreditationNumber: 'ACC-a'
        }),
        version: 2,
        value: expect.objectContaining({
          number: 2,
          closingBalance: { amount: 20, availableAmount: 15 }
        })
      })
      expect(result).toContainEqual({
        ledgerId: buildLedgerId({
          registrationNumber: 'REG-b',
          accreditationNumber: 'ACC-b'
        }),
        version: 1,
        value: expect.objectContaining({
          number: 1,
          closingBalance: { amount: 30, availableAmount: 30 }
        })
      })
    })

    it('leaves out named ledgers with no events', async () => {
      const result = await repository.findLatestInLedgers([
        buildLedgerId({
          registrationNumber: 'REG-empty',
          accreditationNumber: 'ACC-empty'
        })
      ])

      expect(result).toEqual([])
    })

    it('leaves out ledgers that are not named', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-named',
          accreditationNumber: 'ACC-named'
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-other',
          accreditationNumber: 'ACC-other'
        })
      ])

      const result = await repository.findLatestInLedgers([
        buildLedgerId({
          registrationNumber: 'REG-named',
          accreditationNumber: 'ACC-named'
        })
      ])

      expect(result).toHaveLength(1)
      expect(result[0].ledgerId.accreditationNumber).toBe('ACC-named')
    })

    it('does not read a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-owned',
          accreditationNumber: 'ACC-owned'
        })
      ])

      const result = await repository.findLatestInLedgers([
        buildLedgerId({
          organisationNumber: anotherOrganisationNumber(),
          registrationNumber: 'REG-owned',
          accreditationNumber: 'ACC-owned'
        })
      ])

      expect(result).toEqual([])
    })
  })
}
