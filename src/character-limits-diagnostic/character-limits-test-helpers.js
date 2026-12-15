import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import {
  buildLedgerEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import {
  buildSummaryLogRowStateEntry,
  createInMemorySummaryLogRowStatesRepository
} from '#waste-records/test-support.js'
import { partialMock } from '#test/type-helpers.js'

/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { SummaryLogRowStateEntry } from '#waste-records/index.js' */

export const createRepositories = () => ({
  ledgerRepository: createInMemoryLedgerRepository()(),
  summaryLogRowStatesRepository: createInMemorySummaryLogRowStatesRepository()()
})

/** @typedef {ReturnType<typeof createRepositories>} Repositories */

/**
 * A load on an exporter's received loads sheet.
 *
 * @param {string} rowId
 * @param {Record<string, unknown>} data
 * @returns {SummaryLogRowStateEntry}
 */
export const exportedLoad = (rowId, data) =>
  buildSummaryLogRowStateEntry({
    rowId,
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    processingType: PROCESSING_TYPES.EXPORTER,
    data
  })

/**
 * Store a submitted summary log's rows and its ledger event.
 *
 * @param {Repositories} repositories
 * @param {WasteBalanceLedgerId} ledgerId
 * @param {{ number: number, summaryLogId: string, rows: SummaryLogRowStateEntry[] }} submission
 */
export const submit = async (
  { ledgerRepository, summaryLogRowStatesRepository },
  ledgerId,
  { number, summaryLogId, rows }
) => {
  await summaryLogRowStatesRepository.upsertSummaryLogRowStates(
    ledgerId,
    rows,
    toSummaryLogFileId(summaryLogId)
  )
  await ledgerRepository.appendEvents([
    partialMock(
      buildLedgerEvent({
        ...ledgerId,
        number,
        payload: {
          summaryLogId: toSummaryLogFileId(summaryLogId),
          creditTotal: 0
        }
      })
    )
  ])
}
