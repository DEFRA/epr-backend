/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerEvent,
  buildLedgerId,
  buildPrnCancelledAfterIssueEvent,
  buildPrnCreatedEvent,
  buildPrnIssuedEvent,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

export const testFindPrnIdsInLedgerAfterBehaviour = (it) => {
  describe('findPrnIdsInLedgerAfter', () => {
    let repository
    /** @type {{ settled: () => Promise<void> }} */
    let laggingStores

    const ledgerId = buildLedgerId({
      registrationNumber: 'REG-prn-ids',
      accreditationNumber: 'ACC-prn-ids'
    })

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

    it('returns each PRN named by an event past the number once, at the ledger version', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 1,
          payload: { prnId: 'prn-before', amount: 50 }
        }),
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 2,
          payload: { prnId: 'prn-twice', amount: 50 }
        }),
        buildPrnIssuedEvent({
          ...ledgerId,
          number: 3,
          payload: { prnId: 'prn-twice', amount: 50, prnNumber: 'ER2600002' }
        }),
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 4,
          payload: { prnId: 'prn-once', amount: 50 }
        })
      ])

      const { version, value } = await repository.findPrnIdsInLedgerAfter(
        ledgerId,
        1
      )

      expect(version).toBe(4)
      expect(value.toSorted()).toEqual(['prn-once', 'prn-twice'])
    })

    it('leaves out events that name no PRN', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildLedgerEvent({ ...ledgerId, number: 1 }),
        buildPrnCancelledAfterIssueEvent({
          ...ledgerId,
          number: 2,
          payload: { prnId: 'prn-cancelled', amount: 50 }
        })
      ])

      expect(await repository.findPrnIdsInLedgerAfter(ledgerId, 0)).toEqual({
        version: 2,
        value: ['prn-cancelled']
      })
    })

    it('returns no PRN, at the ledger version, when no event is past the number', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 1,
          payload: { prnId: 'prn-caught-up', amount: 50 }
        })
      ])

      expect(await repository.findPrnIdsInLedgerAfter(ledgerId, 1)).toEqual({
        version: 1,
        value: []
      })
    })

    it('returns no PRN, at version 0, from an empty ledger', async () => {
      expect(await repository.findPrnIdsInLedgerAfter(ledgerId, 0)).toEqual({
        version: 0,
        value: []
      })
    })

    it('does not return PRNs from a different ledger', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 1,
          payload: { prnId: 'prn-here', amount: 50 }
        })
      ])
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          registrationNumber: 'REG-elsewhere',
          accreditationNumber: 'ACC-elsewhere',
          number: 1,
          payload: { prnId: 'prn-elsewhere', amount: 50 }
        })
      ])

      expect(
        (await repository.findPrnIdsInLedgerAfter(ledgerId, 0)).value
      ).toEqual(['prn-here'])
    })

    it('does not read a ledger named under a different organisation', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 1,
          payload: { prnId: 'prn-owned', amount: 50 }
        })
      ])

      expect(
        await repository.findPrnIdsInLedgerAfter(
          { ...ledgerId, organisationNumber: anotherOrganisationNumber() },
          0
        )
      ).toEqual({ version: 0, value: [] })
    })
  })
}
