import { describe, it as base } from 'vitest'

import { createInMemoryPrnLedgerCheckpointsRepository } from './inmemory.js'
import { testPrnLedgerCheckpointsRepositoryContract } from './port.contract.js'

/** @import { CheckpointsContext } from './port.contract.js' */

const it = /** @type {import('vitest').TestAPI<CheckpointsContext>} */ (
  base.extend({
    // eslint-disable-next-line no-empty-pattern
    checkpointsRepository: async ({}, use) => {
      await use(createInMemoryPrnLedgerCheckpointsRepository()())
    }
  })
)

describe('in-memory PRN ledger checkpoints repository', () => {
  testPrnLedgerCheckpointsRepositoryContract(it)
})
