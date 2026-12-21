import { COLLECTION_NAME as PACKAGING_RECYCLING_NOTES_COLLECTION_NAME } from './mongodb.js'

/** @import { Db } from 'mongodb' */
/** @import { PrnWatermark, WasteBalanceLedgerRepository } from '#waste-balances/index.js' */
/** @import { DriftResult } from '#packaging-recycling-notes/application/reconcile-stale-prn-projections.js' */

/**
 * Each stored PRN's watermark in the ledger of its accreditation year. A
 * missing watermark reads as `0`.
 *
 * The watermark omits the organisation number, which the catch-up read
 * includes. A registration number belongs to one organisation, so the
 * registration and accreditation numbers plus the unique PRN id already name
 * exactly one event stream.
 */
const WATERMARKS_PIPELINE = [
  {
    $project: {
      _id: 0,
      registrationNumber: '$registration.registrationNumber',
      accreditationNumber: '$accreditation.accreditationNumber',
      year: '$accreditation.accreditationYear',
      prnId: { $toString: '$_id' },
      afterNumber: { $ifNull: ['$lastAppliedEventNumber', 0] }
    }
  }
]

/**
 * Builds the drift query over a database's PRN collection. It reads every
 * PRN's watermark and asks the ledger which notes have events past theirs,
 * keyed per PRN so a sibling advancing the shared ledger cannot falsely flag
 * one (ADR-0047). It only detects drift, so the caller re-reads the tail
 * through the validated catch-up path. The total document count comes from
 * collection metadata (`estimatedDocumentCount`). Every PRN's watermark is held
 * in memory while the ledger is asked.
 *
 * @param {Db} db
 * @param {WasteBalanceLedgerRepository} ledgerRepository
 * @returns {() => Promise<DriftResult>}
 */
export const createDriftQuery = (db, ledgerRepository) => {
  const collection = db.collection(PACKAGING_RECYCLING_NOTES_COLLECTION_NAME)

  return async () => {
    const [total, watermarks] = await Promise.all([
      collection.estimatedDocumentCount(),
      collection.aggregate(WATERMARKS_PIPELINE).toArray()
    ])
    const driftingIds = await ledgerRepository.findPrnIdsWithEventsAfter(
      /** @type {PrnWatermark[]} */ (watermarks)
    )
    return { total, driftingIds }
  }
}
