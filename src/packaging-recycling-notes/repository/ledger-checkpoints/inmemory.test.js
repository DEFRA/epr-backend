import { describe, expect, it as base } from 'vitest'

import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { DEFAULT_LEDGER_ID } from '#waste-records/test-support.js'

import { createInMemoryPrnLedgerCheckpointsRepository } from './inmemory.js'
import { testPrnLedgerCheckpointsRepositoryContract } from './port.contract.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { CheckpointsContext } from './port.contract.js' */

const it = /** @type {import('vitest').TestAPI<CheckpointsContext>} */ (
  base.extend({
    // eslint-disable-next-line no-empty-pattern
    laggingStores: async ({}, use) => {
      await use(createLaggingStores())
    },
    checkpointsRepository: async ({ laggingStores }, use) => {
      await use(
        createInMemoryPrnLedgerCheckpointsRepository(
          /** @type {LaggingStores} */ (laggingStores)
        )()
      )
    }
  })
)

describe('in-memory PRN ledger checkpoints repository', () => {
  testPrnLedgerCheckpointsRepositoryContract(it)

  describe('reads lag writes', () => {
    it('does not list a registered ledger straight away', async ({
      checkpointsRepository
    }) => {
      await checkpointsRepository.registerLedger(DEFAULT_LEDGER_ID)

      expect(await checkpointsRepository.findAll()).toEqual([])
    })

    it('does not show an advanced checkpoint straight away', async ({
      checkpointsRepository,
      laggingStores
    }) => {
      await checkpointsRepository.registerLedger(DEFAULT_LEDGER_ID)
      await laggingStores.settled()

      await checkpointsRepository.advance(DEFAULT_LEDGER_ID, 5)

      expect(await checkpointsRepository.findAll()).toEqual([
        { ledgerId: DEFAULT_LEDGER_ID, checkedUpTo: 0 }
      ])
    })
  })
})
