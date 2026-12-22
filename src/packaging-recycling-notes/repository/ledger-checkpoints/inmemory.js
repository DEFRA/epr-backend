import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { ledgerKey, pickLedgerId } from '#waste-balances/index.js'

/** @import { LaggingStore, LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { LedgerCheckpoint, PrnLedgerCheckpointsRepositoryFactory } from './port.js' */

/** @typedef {LaggingStore<Map<string, LedgerCheckpoint>>} Storage */

/**
 * Create an in-memory PRN ledger checkpoints repository, whose reads lag every
 * write as reads from a MongoDB secondary do.
 *
 * @param {LaggingStores} [laggingStores] - the test's lagging stores, which it
 *   releases to let the reads catch up
 * @returns {PrnLedgerCheckpointsRepositoryFactory}
 */
export const createInMemoryPrnLedgerCheckpointsRepository = (
  laggingStores = createLaggingStores()
) => {
  /** @type {Storage} */
  const storage = laggingStores.createStore(new Map())

  return () => ({
    registerLedger: async (ledgerId) => {
      const key = ledgerKey(ledgerId)
      if (!storage.primary.has(key)) {
        storage.write((primary) =>
          primary.set(key, {
            ledgerId: pickLedgerId(ledgerId),
            checkedUpTo: 0
          })
        )
      }
    },

    findAll: async () => structuredClone([...storage.secondary().values()]),

    advance: async (ledgerId, checkedUpTo) => {
      const key = ledgerKey(ledgerId)
      const checkpoint = storage.primary.get(key)
      if (checkpoint) {
        storage.write((primary) =>
          primary.set(key, {
            ...checkpoint,
            checkedUpTo: Math.max(checkpoint.checkedUpTo, checkedUpTo)
          })
        )
      }
    }
  })
}
