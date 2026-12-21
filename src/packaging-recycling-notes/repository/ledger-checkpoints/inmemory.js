import { ledgerKey, pickLedgerId } from '#waste-balances/index.js'

/** @import { LedgerCheckpoint, PrnLedgerCheckpointsRepositoryFactory } from './port.js' */

/**
 * @returns {PrnLedgerCheckpointsRepositoryFactory}
 */
export const createInMemoryPrnLedgerCheckpointsRepository = () => {
  /** @type {Map<string, LedgerCheckpoint>} */
  const checkpoints = new Map()

  return () => ({
    registerLedger: async (ledgerId) => {
      const key = ledgerKey(ledgerId)
      if (!checkpoints.has(key)) {
        checkpoints.set(key, {
          ledgerId: pickLedgerId(ledgerId),
          checkedUpTo: 0
        })
      }
    },

    findAll: async () => structuredClone([...checkpoints.values()]),

    advance: async (ledgerId, checkedUpTo) => {
      const key = ledgerKey(ledgerId)
      const checkpoint = checkpoints.get(key)
      if (checkpoint) {
        checkpoints.set(key, {
          ...checkpoint,
          checkedUpTo: Math.max(checkpoint.checkedUpTo, checkedUpTo)
        })
      }
    }
  })
}
