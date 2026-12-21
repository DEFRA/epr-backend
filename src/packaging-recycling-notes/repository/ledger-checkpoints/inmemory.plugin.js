import { portAdapter } from '#plugins/port-adapter.js'
import { createInMemoryPrnLedgerCheckpointsRepository } from './inmemory.js'

/**
 * The in-memory adapter for the PRN ledger checkpoints repository, which the
 * test server registers.
 */
export const createInMemoryPrnLedgerCheckpointsRepositoryPlugin = () => {
  const factory = createInMemoryPrnLedgerCheckpointsRepository()

  return portAdapter({
    provides: 'prnLedgerCheckpointsRepository',
    needs: [],
    build: () => () => factory()
  })
}
