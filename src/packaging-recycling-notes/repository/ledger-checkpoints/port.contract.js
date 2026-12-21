import { describe, expect } from 'vitest'

import { nextYear } from '#common/helpers/dates/year.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import {
  anotherOrganisationNumber,
  DEFAULT_LEDGER_ID
} from '#waste-records/test-support.js'

/** @import { WasteBalanceLedgerId } from '#waste-balances/index.js' */
/** @import { PrnLedgerCheckpointsRepository } from './port.js' */

/**
 * @typedef {{ checkpointsRepository: PrnLedgerCheckpointsRepository }} CheckpointsContext
 */

/** @type {WasteBalanceLedgerId} */
const ledgerId = {
  ...DEFAULT_LEDGER_ID,
  accreditationNumber: toAccreditationNumber('ACC-checkpoint')
}

/** @type {WasteBalanceLedgerId} */
const nextYearLedgerId = { ...ledgerId, year: nextYear(ledgerId.year) }

/**
 * @param {import('vitest').TestAPI<CheckpointsContext>} it
 */
export const testPrnLedgerCheckpointsRepositoryContract = (it) => {
  describe('PRN ledger checkpoints repository contract', () => {
    it('lists no ledger before one is registered', async ({
      checkpointsRepository
    }) => {
      expect(await checkpointsRepository.findAll()).toEqual([])
    })

    it('lists a registered ledger at checkpoint 0', async ({
      checkpointsRepository
    }) => {
      await checkpointsRepository.registerLedger(ledgerId)

      expect(await checkpointsRepository.findAll()).toEqual([
        { ledgerId, eventNumber: 0 }
      ])
    })

    it('lists a ledger registered twice once, keeping its checkpoint', async ({
      checkpointsRepository
    }) => {
      await checkpointsRepository.registerLedger(ledgerId)
      await checkpointsRepository.advance(ledgerId, 5)
      await checkpointsRepository.registerLedger(ledgerId)

      expect(await checkpointsRepository.findAll()).toEqual([
        { ledgerId, eventNumber: 5 }
      ])
    })

    it('moves a checkpoint up and never down', async ({
      checkpointsRepository
    }) => {
      await checkpointsRepository.registerLedger(ledgerId)
      await checkpointsRepository.advance(ledgerId, 7)
      await checkpointsRepository.advance(ledgerId, 3)

      expect(await checkpointsRepository.findAll()).toEqual([
        { ledgerId, eventNumber: 7 }
      ])
    })

    it('lists a ledger it advances that was not registered', async ({
      checkpointsRepository
    }) => {
      await checkpointsRepository.advance(ledgerId, 2)

      expect(await checkpointsRepository.findAll()).toEqual([
        { ledgerId, eventNumber: 2 }
      ])
    })

    it('keeps a checkpoint for each ledger, told apart by every part of its id', async ({
      checkpointsRepository
    }) => {
      const otherOrganisationLedgerId = {
        ...ledgerId,
        organisationNumber: anotherOrganisationNumber()
      }
      await checkpointsRepository.registerLedger(ledgerId)
      await checkpointsRepository.registerLedger(nextYearLedgerId)
      await checkpointsRepository.registerLedger(otherOrganisationLedgerId)
      await checkpointsRepository.advance(nextYearLedgerId, 4)

      const checkpoints = await checkpointsRepository.findAll()

      expect(checkpoints).toHaveLength(3)
      expect(checkpoints).toEqual(
        expect.arrayContaining([
          { ledgerId, eventNumber: 0 },
          { ledgerId: nextYearLedgerId, eventNumber: 4 },
          { ledgerId: otherOrganisationLedgerId, eventNumber: 0 }
        ])
      )
    })

    it('records that the ledgers have been seeded', async ({
      checkpointsRepository
    }) => {
      expect(await checkpointsRepository.ledgersSeeded()).toBe(false)

      await checkpointsRepository.markLedgersSeeded()
      await checkpointsRepository.markLedgersSeeded()

      expect(await checkpointsRepository.ledgersSeeded()).toBe(true)
    })
  })
}
