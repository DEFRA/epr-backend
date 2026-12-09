import { toYear } from '#common/helpers/dates/year.js'
import { toSummaryLogFileId } from '#domain/summary-logs/ids.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { RECEIVED_LOADS_FIELDS } from '#domain/summary-logs/table-schemas/exporter/fields.js'
import { WASTE_RECORD_TYPE } from '#domain/waste-records/model.js'
import { createInMemoryLedgerRepository } from '#waste-balances/repository/ledger-inmemory.js'
import {
  buildLedgerEvent,
  buildLedgerId
} from '#waste-balances/repository/ledger-test-data.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/repository/inmemory.js'
import { buildSummaryLogRowStateEntry } from '#waste-records/repository/test-data.js'
import { incompleteRowsOf } from './incomplete-rows.js'

const ledgerId = buildLedgerId({ year: toYear(2026) })

/**
 * @param {string} rowId
 * @param {Record<string, unknown>} [data]
 */
const receivedForExport = (rowId, data = {}) =>
  buildSummaryLogRowStateEntry({
    rowId,
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    processingType: PROCESSING_TYPES.EXPORTER,
    data
  })

describe('incompleteRowsOf', () => {
  it('keeps the latest submitted log’s incomplete rows, of its linking table only', async () => {
    const ledgerRepository = createInMemoryLedgerRepository()()
    const summaryLogRowStatesRepository =
      createInMemorySummaryLogRowStatesRepository()()
    await summaryLogRowStatesRepository.upsertSummaryLogRowStates(
      ledgerId,
      [
        receivedForExport('1001', {
          [RECEIVED_LOADS_FIELDS.DATE_RECEIVED_BY_OSR]: '2026-06-01'
        }),
        receivedForExport('1002'),
        buildSummaryLogRowStateEntry({
          rowId: '5001',
          wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
          processingType: PROCESSING_TYPES.EXPORTER,
          data: {}
        })
      ],
      toSummaryLogFileId('log-1')
    )
    await ledgerRepository.appendEvents([
      buildLedgerEvent({
        ...ledgerId,
        payload: { summaryLogId: toSummaryLogFileId('log-1'), creditTotal: 0 }
      })
    ])

    const rows = await incompleteRowsOf(
      { ledgerRepository, summaryLogRowStatesRepository },
      ledgerId
    )

    expect(rows.map(({ rowId }) => rowId)).toEqual(['1002'])
  })
})
