import { ledgerKey, pickLedgerId } from '#waste-balances/index.js'

/** @import { LedgerCheckpoint, PrnLedgerCheckpointsRepositoryFactory } from './port.js' */

/**
 * @returns {PrnLedgerCheckpointsRepositoryFactory}
 */
export const createInMemoryPrnLedgerCheckpointsRepository = () => {
  /** @type {Map<string, LedgerCheckpoint>} */
  const checkpoints = new Map()
  let seeded = false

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
      const key = ledgerKey(ledgerId)
      const current = checkpoints.get(key)?.eventNumber ?? 0
      checkpoints.set(key, {
        ledgerId: pickLedgerId(ledgerId),
        eventNumber: Math.max(current, eventNumber)
      })
    },

    ledgersSeeded: async () => seeded,

    markLedgersSeeded: async () => {
      seeded = true
    }
  })
}
