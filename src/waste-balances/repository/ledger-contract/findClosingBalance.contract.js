/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  buildPrnCreatedEvent,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

const LEDGER = buildLedgerId({
  registrationNumber: 'REG-closing',
  accreditationNumber: 'ACC-closing'
})

export const testFindClosingBalanceBehaviour = (it) => {
  describe('findClosingBalance', () => {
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

    it('returns nothing at version 0 when the ledger is empty', async () => {
      expect(await repository.findClosingBalance(LEDGER)).toEqual({
        version: 0,
        value: null
      })
    })

    it('returns the closing balance of the latest event, at its number', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          ...LEDGER,
          number: 1,
          closingBalance: { amount: 100, availableAmount: 100 }
        }),
        buildPrnCreatedEvent({
          ...LEDGER,
          number: 2,
          openingBalance: { amount: 100, availableAmount: 100 },
          closingBalance: { amount: 100, availableAmount: 60 }
        })
      ])

      expect(await repository.findClosingBalance(LEDGER)).toEqual({
        version: 2,
        value: { amount: 100, availableAmount: 60 }
      })
    })

    it('treats null and non-null accreditation numbers as separate ledgers', async () => {
      const registeredOnly = buildLedgerId({
        registrationNumber: 'REG-closing-null',
        accreditationNumber: null
      })
      const accredited = buildLedgerId({
        registrationNumber: 'REG-closing-null',
        accreditationNumber: 'ACC-closing-non-null'
      })
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          ...registeredOnly,
          number: 1,
          closingBalance: { amount: 10, availableAmount: 10 }
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          ...accredited,
          number: 1,
          closingBalance: { amount: 20, availableAmount: 20 }
        })
      ])

      expect(
        (await repository.findClosingBalance(registeredOnly)).value
      ).toEqual({
        amount: 10,
        availableAmount: 10
      })
      expect((await repository.findClosingBalance(accredited)).value).toEqual({
        amount: 20,
        availableAmount: 20
      })
    })

    it('does not read a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({ ...LEDGER, number: 1 })
      ])

      expect(
        await repository.findClosingBalance({
          ...LEDGER,
          organisationNumber: anotherOrganisationNumber()
        })
      ).toEqual({ version: 0, value: null })
    })

    it('round-trips high-precision amounts exactly', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({
          ...LEDGER,
          number: 1,
          payload: { summaryLogId: 'log-precise', creditTotal: 200.005 },
          openingBalance: { amount: 0, availableAmount: 0 },
          closingBalance: { amount: 200.005, availableAmount: 200.005 }
        })
      ])

      expect((await repository.findClosingBalance(LEDGER)).value).toEqual({
        amount: 200.005,
        availableAmount: 200.005
      })
    })
  })
}
