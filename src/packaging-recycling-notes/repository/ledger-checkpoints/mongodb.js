import { ledgerIdKeys, pickLedgerId } from '#waste-balances/index.js'

/** @import { Collection, Db } from 'mongodb' */
/** @import { WasteBalanceLedgerId } from '#waste-balances/index.js' */
/** @import { PrnLedgerCheckpointsRepositoryFactory } from './port.js' */

/** @typedef {WasteBalanceLedgerId & { checkedUpTo: number }} CheckpointDocument */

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
    { name: 'ledger', unique: true },
    undefined
  )

  return () => ({
    registerLedger: async (ledgerId) => {
      await checkpoints.updateOne(
        pickLedgerId(ledgerId),
        { $setOnInsert: { checkedUpTo: 0 } },
        { upsert: true }
      )
    },

    findAll: async () =>
      (await checkpoints.find({}).toArray()).map((doc) => ({
        ledgerId: pickLedgerId(doc),
        checkedUpTo: doc.checkedUpTo
      })),

    advance: async (ledgerId, checkedUpTo) => {
      await checkpoints.updateOne(pickLedgerId(ledgerId), {
        $max: { checkedUpTo }
      })
    }
  })
}
