/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

export const testDeleteAllInLedgerBehaviour = (it) => {
  describe('deleteAllInLedger (@migration PAE-1382)', () => {
    /** @type {import('../ledger-port.js').WasteBalanceLedgerRepository} */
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

    it('deletes all events for the given ledgerId and returns the count', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-del',
          accreditationNumber: 'ACC-del',
          number: 1
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-del',
          accreditationNumber: 'ACC-del',
          number: 2,
          payload: { summaryLogId: 'log-2', creditTotal: 200 }
        })
      ])

      const count = await repository.deleteAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-del',
          accreditationNumber: 'ACC-del'
        })
      )

      expect(count).toBe(2)
      await laggingStores.settled()

      expect(
        (
          await repository.findLedgerHead(
            buildLedgerId({
              registrationNumber: 'REG-del',
              accreditationNumber: 'ACC-del'
            })
          )
        ).value
      ).toBeNull()
    })

    it('returns 0 when the ledger is empty', async () => {
      const count = await repository.deleteAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-empty',
          accreditationNumber: 'ACC-empty'
        })
      )

      expect(count).toBe(0)
    })

    it('does not affect events in other ledgers', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-keep',
          accreditationNumber: 'ACC-keep',
          number: 1
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-remove',
          accreditationNumber: 'ACC-remove',
          number: 1
        })
      ])

      await repository.deleteAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-remove',
          accreditationNumber: 'ACC-remove'
        })
      )
      await laggingStores.settled()

      const kept = (
        await repository.findLedgerHead(
          buildLedgerId({
            registrationNumber: 'REG-keep',
            accreditationNumber: 'ACC-keep'
          })
        )
      ).value?.latest
      expect(kept?.registrationNumber).toBe(
        buildLedgerId({ registrationNumber: 'REG-keep' }).registrationNumber
      )
    })

    it('deletes nothing from a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-owned',
          accreditationNumber: 'ACC-owned',
          number: 1
        })
      ])

      const count = await repository.deleteAllInLedger(
        buildLedgerId({
          organisationNumber: anotherOrganisationNumber(),
          registrationNumber: 'REG-owned',
          accreditationNumber: 'ACC-owned'
        })
      )

      expect(count).toBe(0)
      await laggingStores.settled()

      const survivor = (
        await repository.findLedgerHead(
          buildLedgerId({
            registrationNumber: 'REG-owned',
            accreditationNumber: 'ACC-owned'
          })
        )
      ).value?.latest
      expect(survivor?.number).toBe(1)
    })

    it("deletes one accreditation's ledgerId without touching the same registration's registered-only ledger", async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-shared',
          accreditationNumber: 'ACC-1',
          number: 1
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          registrationNumber: 'REG-shared',
          accreditationNumber: null,
          number: 1,
          payload: { summaryLogId: 'reg-only-log', creditTotal: 0 },
          closingBalance: { amount: 0, availableAmount: 0 }
        })
      ])

      const count = await repository.deleteAllInLedger(
        buildLedgerId({
          registrationNumber: 'REG-shared',
          accreditationNumber: 'ACC-1'
        })
      )

      expect(count).toBe(1)
      await laggingStores.settled()

      expect(
        (
          await repository.findLedgerHead(
            buildLedgerId({
              registrationNumber: 'REG-shared',
              accreditationNumber: 'ACC-1'
            })
          )
        ).value
      ).toBeNull()

      const registeredOnlyLedger = (
        await repository.findLedgerHead(
          buildLedgerId({
            registrationNumber: 'REG-shared',
            accreditationNumber: null
          })
        )
      ).value?.latest
      expect(registeredOnlyLedger?.accreditationNumber).toBeNull()
    })
  })
}
