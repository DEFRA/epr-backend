/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

const YEAR_2026 = toYear(2026)
const YEAR_2027 = toYear(2027)

/**
 * The same registration's registered-only ledgers in two years. An accredited
 * ledger needs no such pair, because each year's accreditation has its own
 * number.
 */
const REGISTERED_ONLY = Object.freeze({
  2026: buildLedgerId({ accreditationNumber: null, year: YEAR_2026 }),
  2027: buildLedgerId({ accreditationNumber: null, year: YEAR_2027 })
})

const ACCREDITED = buildLedgerId({ year: YEAR_2026 })

export const testYearBehaviour = (it) => {
  describe('year', () => {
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

    describe('a registered-only ledger', () => {
      it('starts each year at slot 1', async () => {
        await seedLedgerEvents(repository, laggingStores, [
          buildLedgerEvent({ ...REGISTERED_ONLY[2026], number: 1 })
        ])
        await seedLedgerEvents(repository, laggingStores, [
          buildLedgerEvent({ ...REGISTERED_ONLY[2027], number: 1 })
        ])

        expect(
          (await repository.findAllInLedger(REGISTERED_ONLY[2026])).value.map(
            (e) => e.year
          )
        ).toEqual([2026])
        expect(
          (await repository.findAllInLedger(REGISTERED_ONLY[2027])).value.map(
            (e) => e.year
          )
        ).toEqual([2027])
      })

      it("keeps each year's balance apart", async () => {
        await seedLedgerEvents(repository, laggingStores, [
          buildLedgerEvent({
            ...REGISTERED_ONLY[2026],
            payload: { summaryLogId: 'log-2026', creditTotal: 100 },
            closingBalance: { amount: 100, availableAmount: 100 }
          })
        ])
        await seedLedgerEvents(repository, laggingStores, [
          buildLedgerEvent({
            ...REGISTERED_ONLY[2027],
            payload: { summaryLogId: 'log-2027', creditTotal: 30 },
            closingBalance: { amount: 30, availableAmount: 30 }
          })
        ])

        expect(
          ((await repository.findLedgerHead(REGISTERED_ONLY[2026])).value
            ?.latest).closingBalance
        ).toEqual({ amount: 100, availableAmount: 100 })
        expect(
          ((await repository.findLedgerHead(REGISTERED_ONLY[2027])).value
            ?.latest).closingBalance
        ).toEqual({ amount: 30, availableAmount: 30 })
        expect(
          await repository.findLatestInLedgers([
            REGISTERED_ONLY[2026],
            REGISTERED_ONLY[2027]
          ])
        ).toHaveLength(2)
      })

      it('reports the latest submitted summary log of each year', async () => {
        await seedLedgerEvents(repository, laggingStores, [
          buildLedgerEvent({
            ...REGISTERED_ONLY[2026],
            payload: { summaryLogId: 'log-2026', creditTotal: 100 }
          })
        ])
        await seedLedgerEvents(repository, laggingStores, [
          buildLedgerEvent({
            ...REGISTERED_ONLY[2027],
            payload: { summaryLogId: 'log-2027', creditTotal: 30 }
          })
        ])

        expect(
          await repository.findLatestSubmittedSummaryLogPerLedger()
        ).toEqual(
          expect.arrayContaining([
            { ledgerId: REGISTERED_ONLY[2026], summaryLogId: 'log-2026' },
            { ledgerId: REGISTERED_ONLY[2027], summaryLogId: 'log-2027' }
          ])
        )
      })

      it("deletes one year's events and leaves the other's", async () => {
        await seedLedgerEvents(repository, laggingStores, [
          buildLedgerEvent({ ...REGISTERED_ONLY[2026] })
        ])
        await seedLedgerEvents(repository, laggingStores, [
          buildLedgerEvent({ ...REGISTERED_ONLY[2027] })
        ])

        expect(await repository.deleteAllInLedger(REGISTERED_ONLY[2026])).toBe(
          1
        )
        expect(
          (await repository.findAllInLedger(REGISTERED_ONLY[2027])).value
        ).toHaveLength(1)
      })
    })

    it('refuses an event without its year, storing nothing', async () => {
      const { year: _year, ...withoutYear } = buildLedgerEvent({
        ...ACCREDITED
      })

      await expect(repository.appendEvents([withoutYear])).rejects.toThrow(
        'Invalid ledger event data: "year" is required'
      )
      expect((await repository.findLedgerHead(ACCREDITED)).value).toBeNull()
    })
  })
}
