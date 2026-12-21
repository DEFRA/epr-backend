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
          eventNumber: 0
        })
      }
    },

    findAll: async () => structuredClone([...checkpoints.values()]),

    advance: async (ledgerId, eventNumber) => {
      const checkpoint = checkpoints.get(ledgerKey(ledgerId))
      if (checkpoint) {
        checkpoint.eventNumber = Math.max(checkpoint.eventNumber, eventNumber)
      }
    }
  })
}
