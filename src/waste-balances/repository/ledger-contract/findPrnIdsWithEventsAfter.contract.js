/** @import { TestAPI } from 'vitest' */
/** @import { LedgerContractContext } from '../ledger-test-helpers.js' */
/** @import { WasteBalanceLedgerRepository } from '../ledger-port.js' */
import { describe, beforeEach, expect } from 'vitest'

import { anotherOrganisationNumber } from '#waste-records/test-support.js'

import {
  buildLedgerId,
  buildPrnCreatedEvent,
  buildPrnIssuedEvent,
  seedLedgerEvents
} from '../ledger-test-helpers.js'

/**
 * The numbers a note's watermark names its ledger by.
 *
 * @param {import('../ledger-schema.js').WasteBalanceLedgerId} ledgerId
 */
const placeOf = ({ registrationNumber, accreditationNumber, year }) => ({
  registrationNumber,
  accreditationNumber,
  year
})

/**
 * @param {TestAPI<LedgerContractContext>} it
 */
export const testFindPrnIdsWithEventsAfterBehaviour = (it) => {
  describe('findPrnIdsWithEventsAfter', () => {
    /** @type {WasteBalanceLedgerRepository} */
    let repository
    /** @type {LedgerContractContext['laggingStores']} */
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

    it('returns an empty array when no notes are named', async () => {
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({ registrationNumber: 'REG-unnamed-notes' })
      ])

      expect(await repository.findPrnIdsWithEventsAfter([])).toEqual([])
    })

    it('returns a note with an event in its ledger past its watermark', async () => {
      const ledgerId = buildLedgerId({
        registrationNumber: 'REG-behind',
        accreditationNumber: 'ACC-behind'
      })
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 1,
          payload: { prnId: 'prn-behind', amount: 50 }
        }),
        buildPrnIssuedEvent({
          ...ledgerId,
          number: 2,
          payload: { prnId: 'prn-behind', amount: 50, prnNumber: 'ER2600001' }
        })
      ])

      const result = await repository.findPrnIdsWithEventsAfter([
        { ...placeOf(ledgerId), prnId: 'prn-behind', afterNumber: 1 }
      ])

      expect(result).toEqual(['prn-behind'])
    })

    it('leaves out a note whose events are all at or below its watermark', async () => {
      const ledgerId = buildLedgerId({
        registrationNumber: 'REG-level',
        accreditationNumber: 'ACC-level'
      })
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 1,
          payload: { prnId: 'prn-level', amount: 50 }
        })
      ])

      const result = await repository.findPrnIdsWithEventsAfter([
        { ...placeOf(ledgerId), prnId: 'prn-level', afterNumber: 1 }
      ])

      expect(result).toEqual([])
    })

    it('leaves out a note with no events', async () => {
      const result = await repository.findPrnIdsWithEventsAfter([
        {
          ...placeOf(
            buildLedgerId({
              registrationNumber: 'REG-no-events',
              accreditationNumber: 'ACC-no-events'
            })
          ),
          prnId: 'prn-no-events',
          afterNumber: 0
        }
      ])

      expect(result).toEqual([])
    })

    it('does not return a note because another note in its ledger has moved on', async () => {
      const ledgerId = buildLedgerId({
        registrationNumber: 'REG-siblings',
        accreditationNumber: 'ACC-siblings'
      })
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 1,
          payload: { prnId: 'prn-level-sibling', amount: 50 }
        }),
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 2,
          payload: { prnId: 'prn-moving-sibling', amount: 50 }
        }),
        buildPrnIssuedEvent({
          ...ledgerId,
          number: 3,
          payload: {
            prnId: 'prn-moving-sibling',
            amount: 50,
            prnNumber: 'ER2600002'
          }
        })
      ])

      const result = await repository.findPrnIdsWithEventsAfter([
        { ...placeOf(ledgerId), prnId: 'prn-level-sibling', afterNumber: 1 },
        { ...placeOf(ledgerId), prnId: 'prn-moving-sibling', afterNumber: 2 }
      ])

      expect(result).toEqual(['prn-moving-sibling'])
    })

    it('does not read a note’s events from another ledger', async () => {
      const ledgerId = buildLedgerId({
        registrationNumber: 'REG-own-ledger',
        accreditationNumber: 'ACC-own-ledger'
      })
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          accreditationNumber: 'ACC-other-ledger',
          number: 1,
          payload: { prnId: 'prn-own-ledger', amount: 50 }
        })
      ])

      const result = await repository.findPrnIdsWithEventsAfter([
        { ...placeOf(ledgerId), prnId: 'prn-own-ledger', afterNumber: 0 }
      ])

      expect(result).toEqual([])
    })

    it('names a note’s ledger without its organisation number', async () => {
      const ledgerId = buildLedgerId({
        registrationNumber: 'REG-any-organisation',
        accreditationNumber: 'ACC-any-organisation'
      })
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          organisationNumber: anotherOrganisationNumber(),
          number: 1,
          payload: { prnId: 'prn-any-organisation', amount: 50 }
        })
      ])

      const result = await repository.findPrnIdsWithEventsAfter([
        { ...placeOf(ledgerId), prnId: 'prn-any-organisation', afterNumber: 0 }
      ])

      expect(result).toEqual(['prn-any-organisation'])
    })

    it('reads watermark values that begin with `$` as literals, not as field paths or variables', async () => {
      const ledgerId = buildLedgerId({
        registrationNumber: '$registrationNumber',
        accreditationNumber: '$accreditationNumber'
      })
      await seedLedgerEvents(repository, laggingStores, [
        buildPrnCreatedEvent({
          ...ledgerId,
          number: 1,
          payload: { prnId: '$$prnId', amount: 50 }
        })
      ])

      const result = await repository.findPrnIdsWithEventsAfter([
        { ...placeOf(ledgerId), prnId: '$$prnId', afterNumber: 0 }
      ])

      expect(result).toEqual(['$$prnId'])
    })

    it('answers for every note in a large set', async () => {
      const ledgerId = buildLedgerId({
        registrationNumber: 'REG-many-notes',
        accreditationNumber: 'ACC-many-notes'
      })
      const noteCount = 2500
      const prnIds = Array.from(
        { length: noteCount },
        (_, index) => `prn-many-${index}`
      )
      await seedLedgerEvents(
        repository,
        laggingStores,
        prnIds.map((prnId, index) =>
          buildPrnCreatedEvent({
            ...ledgerId,
            number: index + 1,
            payload: { prnId, amount: 1 }
          })
        )
      )
      const behind = prnIds.filter((_, index) => index % 500 === 0)

      const result = await repository.findPrnIdsWithEventsAfter(
        prnIds.map((prnId, index) => ({
          ...placeOf(ledgerId),
          prnId,
          afterNumber: behind.includes(prnId) ? 0 : index + 1
        }))
      )

      expect(result.toSorted()).toEqual(behind.toSorted())
    })
  })
}
