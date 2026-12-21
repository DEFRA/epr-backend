import { ledgerIdKeys, pickLedgerId } from '#waste-balances/index.js'

/** @import { Collection, Db } from 'mongodb' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/index.js' */
/** @import { PrnLedgerCheckpointsRepositoryFactory } from './port.js' */

/** @typedef {WasteBalanceLedgerId & { eventNumber: number }} CheckpointDocument */

const COLLECTION_NAME = 'prn-ledger-checkpoints'

/**
 * @param {Db} db
 * @returns {Promise<PrnLedgerCheckpointsRepositoryFactory>}
 */
export const createMongoPrnLedgerCheckpointsRepository = async (db) => {
  /** @type {Collection<CheckpointDocument>} */
  const checkpoints = db.collection(COLLECTION_NAME)

  await checkpoints.createIndex(
    Object.fromEntries(Object.keys(ledgerIdKeys).map((field) => [field, 1])),
    { name: 'ledger', unique: true }
  )

  return () => ({
    registerLedger: async (ledgerId) => {
      await checkpoints.updateOne(
        pickLedgerId(ledgerId),
        { $setOnInsert: { eventNumber: 0 } },
        { upsert: true }
      )
    },

    findAll: async () =>
      (await checkpoints.find({}).toArray()).map((doc) => ({
        ledgerId: pickLedgerId(doc),
        eventNumber: doc.eventNumber
      })),

    advance: async (ledgerId, eventNumber) => {
      await checkpoints.updateOne(
        pickLedgerId(ledgerId),
        { $max: { eventNumber } },
        { upsert: true }
      )
    }
  })
}
