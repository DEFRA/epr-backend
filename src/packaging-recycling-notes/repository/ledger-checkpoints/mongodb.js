import { ledgerIdKeys, pickLedgerId } from '#waste-balances/index.js'

/** @import { Db } from 'mongodb' */
/** @import { PrnLedgerCheckpointsRepositoryFactory } from './port.js' */

export const COLLECTION_NAME = 'prn-ledger-checkpoints'
export const SEEDING_COLLECTION_NAME = 'prn-ledger-checkpoints-seeding'

const LEDGERS_SEEDED_ID = 'ledgers-seeded'

/**
 * @param {Db} db
 * @returns {Promise<PrnLedgerCheckpointsRepositoryFactory>}
 */
export const createMongoPrnLedgerCheckpointsRepository = async (db) => {
  const checkpoints = db.collection(COLLECTION_NAME)
  const seeding = db.collection(SEEDING_COLLECTION_NAME)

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
        ledgerId: pickLedgerId(/** @type {*} */ (doc)),
        eventNumber: doc.eventNumber
      })),

    advance: async (ledgerId, eventNumber) => {
      await checkpoints.updateOne(
        pickLedgerId(ledgerId),
        { $max: { eventNumber } },
        { upsert: true }
      )
    },

    ledgersSeeded: async () =>
      (await seeding.countDocuments({
        _id: /** @type {*} */ (LEDGERS_SEEDED_ID)
      })) > 0,

    markLedgersSeeded: async () => {
      await seeding.updateOne(
        { _id: /** @type {*} */ (LEDGERS_SEEDED_ID) },
        { $set: { seededAt: new Date() } },
        { upsert: true }
      )
    }
  })
}
