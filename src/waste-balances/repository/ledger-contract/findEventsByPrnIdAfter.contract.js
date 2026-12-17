/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import { errorCodes } from '#common/enums/error-codes.js'

import { LEDGER_EVENT_KIND } from '../ledger-schema.js'
import {
  buildLedgerId,
  buildPrnCancelledAfterIssueEvent,
  buildPrnCreatedEvent,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

export const testFindEventsByPrnIdAfterBehaviour = (it) => {
  describe('findEventsByPrnIdAfter', () => {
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

    it('returns events with number greater than the watermark', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          registrationNumber: 'REG-prn',
          accreditationNumber: 'ACC-prn',
          number: 1,
          payload: { prnId: 'prn-watermark', amount: 50 }
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCancelledAfterIssueEvent({
          registrationNumber: 'REG-prn',
          accreditationNumber: 'ACC-prn',
          number: 2,
          payload: { prnId: 'prn-watermark', amount: 50 }
        })
      ])

      const result = await repository.findEventsByPrnIdAfter(
        buildLedgerId({
          registrationNumber: 'REG-prn',
          accreditationNumber: 'ACC-prn'
        }),
        'prn-watermark',
        0
      )

      expect(result).toHaveLength(2)
      expect(result[0].number).toBe(1)
      expect(result[0].kind).toBe(LEDGER_EVENT_KIND.PRN_CREATED)
      expect(result[1].number).toBe(2)
      expect(result[1].kind).toBe(LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE)
    })

    it('filters out events at or below the watermark', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          registrationNumber: 'REG-wm',
          accreditationNumber: 'ACC-wm',
          number: 1,
          payload: { prnId: 'prn-filter', amount: 50 }
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCancelledAfterIssueEvent({
          registrationNumber: 'REG-wm',
          accreditationNumber: 'ACC-wm',
          number: 2,
          payload: { prnId: 'prn-filter', amount: 50 }
        })
      ])

      const result = await repository.findEventsByPrnIdAfter(
        buildLedgerId({
          registrationNumber: 'REG-wm',
          accreditationNumber: 'ACC-wm'
        }),
        'prn-filter',
        1
      )

      expect(result).toHaveLength(1)
      expect(result[0].number).toBe(2)
    })

    it('returns an empty array when no events exist after watermark', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          registrationNumber: 'REG-caught-up',
          accreditationNumber: 'ACC-caught-up',
          number: 1,
          payload: { prnId: 'prn-caught-up', amount: 50 }
        })
      ])

      const result = await repository.findEventsByPrnIdAfter(
        buildLedgerId({
          registrationNumber: 'REG-caught-up',
          accreditationNumber: 'ACC-caught-up'
        }),
        'prn-caught-up',
        1
      )

      expect(result).toEqual([])
    })

    it('returns an empty array when no events exist for the prnId', async () => {
      const result = await repository.findEventsByPrnIdAfter(
        buildLedgerId({
          registrationNumber: 'REG-none',
          accreditationNumber: 'ACC-none'
        }),
        'prn-nonexistent',
        0
      )

      expect(result).toEqual([])
    })

    it('does not return events from a different ledger', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          registrationNumber: 'REG-a',
          accreditationNumber: 'ACC-a',
          number: 1,
          payload: { prnId: 'prn-shared', amount: 50 }
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          registrationNumber: 'REG-b',
          accreditationNumber: 'ACC-b',
          number: 1,
          payload: { prnId: 'prn-shared', amount: 30 }
        })
      ])

      const result = await repository.findEventsByPrnIdAfter(
        buildLedgerId({
          registrationNumber: 'REG-a',
          accreditationNumber: 'ACC-a'
        }),
        'prn-shared',
        0
      )

      expect(result).toHaveLength(1)
      expect(result[0].registrationNumber).toBe('REG-a')
      expect(result[0].accreditationNumber).toBe('ACC-a')
    })

    describe('with a minimum event number', () => {
      const ledgerId = buildLedgerId({
        registrationNumber: 'REG-minimum',
        accreditationNumber: 'ACC-minimum'
      })

      it("returns the note's events once the ledger has reached the minimum, whichever note that event concerns", async () => {
        const [noteEvent] = await seedLedgerEvents(repository, laggingStores, [
          buildPrnCreatedEvent({
            ...ledgerId,
            number: 1,
            payload: { prnId: 'prn-minimum', amount: 50 }
          }),
          buildPrnCreatedEvent({
            ...ledgerId,
            number: 2,
            payload: { prnId: 'prn-other', amount: 50 }
          })
        ])

        expect(
          await repository.findEventsByPrnIdAfter(ledgerId, 'prn-minimum', 0, 2)
        ).toEqual([noteEvent])
        expect(
          await repository.findEventsByPrnIdAfter(ledgerId, 'prn-minimum', 1, 2)
        ).toEqual([])
      })

      it('returns an empty array from an empty ledger when the minimum is zero', async () => {
        expect(
          await repository.findEventsByPrnIdAfter(ledgerId, 'prn-minimum', 0, 0)
        ).toEqual([])
      })

      it('throws a consistency timeout when the ledger does not reach the minimum', async () => {
        await seedLedgerEvents(repository, laggingStores, [
          buildPrnCreatedEvent({
            ...ledgerId,
            number: 1,
            payload: { prnId: 'prn-minimum', amount: 50 }
          })
        ])

        await expect(
          repository.findEventsByPrnIdAfter(ledgerId, 'prn-minimum', 0, 2)
        ).rejects.toMatchObject({
          isBoom: true,
          code: errorCodes.consistencyTimeout,
          output: { statusCode: 500 }
        })
      })
    })

    it('does not read a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          registrationNumber: 'REG-owned',
          accreditationNumber: 'ACC-owned',
          number: 1,
          payload: { prnId: 'prn-owned', amount: 50 }
        })
      ])

      const result = await repository.findEventsByPrnIdAfter(
        buildLedgerId({
          organisationNumber: anotherOrganisationNumber(),
          registrationNumber: 'REG-owned',
          accreditationNumber: 'ACC-owned'
        }),
        'prn-owned',
        0
      )

      expect(result).toEqual([])
    })
  })
}
