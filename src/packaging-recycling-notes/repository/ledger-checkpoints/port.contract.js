import { describe, expect } from 'vitest'

import { nextYear } from '#common/helpers/dates/year.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import {
  anotherOrganisationNumber,
  DEFAULT_LEDGER_ID
} from '#waste-records/test-support.js'

/** @import { WasteBalanceLedgerId } from '#waste-balances/index.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { PrnLedgerCheckpointsRepository } from './port.js' */

/**
 * @typedef {{
 *   checkpointsRepository: PrnLedgerCheckpointsRepository,
 *   laggingStores: Pick<LaggingStores, 'settled'>
 * }} CheckpointsContext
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
      checkpointsRepository,
      laggingStores
    }) => {
      await checkpointsRepository.registerLedger(ledgerId)
      await laggingStores.settled()

      expect(await checkpointsRepository.findAll()).toEqual([
        { ledgerId, checkedUpTo: 0 }
      ])
    })

    it('lists a ledger registered twice once, keeping its checkpoint', async ({
      checkpointsRepository,
      laggingStores
    }) => {
      await checkpointsRepository.registerLedger(ledgerId)
      await checkpointsRepository.advance(ledgerId, 5)
      await checkpointsRepository.registerLedger(ledgerId)
      await laggingStores.settled()

      expect(await checkpointsRepository.findAll()).toEqual([
        { ledgerId, checkedUpTo: 5 }
      ])
    })

    it('moves a checkpoint up and never down', async ({
      checkpointsRepository,
      laggingStores
    }) => {
      await checkpointsRepository.registerLedger(ledgerId)
      await checkpointsRepository.advance(ledgerId, 7)
      await checkpointsRepository.advance(ledgerId, 3)
      await laggingStores.settled()

      expect(await checkpointsRepository.findAll()).toEqual([
        { ledgerId, checkedUpTo: 7 }
      ])
    })

    it('leaves an unlisted ledger unlisted when asked to advance it', async ({
      checkpointsRepository,
      laggingStores
    }) => {
      await checkpointsRepository.advance(ledgerId, 2)
      await laggingStores.settled()

      expect(await checkpointsRepository.findAll()).toEqual([])
    })

    it('keeps a checkpoint for each ledger, told apart by every part of its id', async ({
      checkpointsRepository,
      laggingStores
    }) => {
      const otherOrganisationLedgerId = {
        ...ledgerId,
        organisationNumber: anotherOrganisationNumber()
      }
      await checkpointsRepository.registerLedger(ledgerId)
      await checkpointsRepository.registerLedger(nextYearLedgerId)
      await checkpointsRepository.registerLedger(otherOrganisationLedgerId)
      await checkpointsRepository.advance(nextYearLedgerId, 4)
      await laggingStores.settled()

      const checkpoints = await checkpointsRepository.findAll()

      expect(checkpoints).toHaveLength(3)
      expect(checkpoints).toEqual(
        expect.arrayContaining([
          { ledgerId, checkedUpTo: 0 },
          { ledgerId: nextYearLedgerId, checkedUpTo: 4 },
          { ledgerId: otherOrganisationLedgerId, checkedUpTo: 0 }
        ])
      )
    })
  })
}
