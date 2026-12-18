import { describe, it as base, expect } from 'vitest'

import { createInMemorySummaryLogRowStatesRepository } from './inmemory.js'
import { testSummaryLogRowStatesRepositoryContract } from './port.contract.js'
import { buildSummaryLogRowStateEntry, DEFAULT_LEDGER_ID } from './test-data.js'
import { calendarDate } from '#common/helpers/date-formatter.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { SummaryLogRowStatesRepository, SummaryLogRowStatesRepositoryFactory } from './port.js' */

const it = /** @type {import('vitest').TestAPI<{
  laggingStores: LaggingStores,
  summaryLogRowStatesRepository: SummaryLogRowStatesRepositoryFactory
}>} */ (
  base.extend({
    // eslint-disable-next-line no-empty-pattern
    laggingStores: async ({}, use) => {
      await use(createLaggingStores())
    },
    summaryLogRowStatesRepository: async ({ laggingStores }, use) => {
      await use(
        createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)
      )
    }
  })
)

describe('summary-log row states repository - in-memory implementation', () => {
  it('exposes the row-state port surface', () => {
    const repository = createInMemorySummaryLogRowStatesRepository()()
    expect(repository.upsertSummaryLogRowStates).toBeTypeOf('function')
    expect(repository.findWasteRecordStatesForSummaryLog).toBeTypeOf('function')
  })

  it('seeds storage from the provided initial state documents', async () => {
    const repository = createInMemorySummaryLogRowStatesRepository([
      {
        id: 'seed-1',
        ...DEFAULT_LEDGER_ID,
        wasteRecordType: 'received',
        rowId: 'row-1',
        processingType: 'REPROCESSOR_INPUT',
        data: { tonnage: 10 },
        classification: {
          outcome: 'INCLUDED',
          reasons: [],
          transactionAmount: 10
        },
        summaryLogIds: [toSummaryLogFileId('log-seed')]
      }
    ])()

    const committed = await repository.findWasteRecordStatesForSummaryLog(
      DEFAULT_LEDGER_ID,
      toSummaryLogFileId('log-seed')
    )
    expect(committed).toEqual([
      {
        rowId: 'row-1',
        wasteRecordType: 'received',
        processingType: 'REPROCESSOR_INPUT',
        data: { tonnage: 10 },
        classification: {
          outcome: 'INCLUDED',
          reasons: [],
          transactionAmount: 10
        }
      }
    ])
  })

  testSummaryLogRowStatesRepositoryContract(it)

  describe('reads lag writes', () => {
    const fileId = toSummaryLogFileId('log-1')
    const { organisationNumber, registrationNumber } = DEFAULT_LEDGER_ID
    const entry = buildSummaryLogRowStateEntry({
      data: { DATE_RECEIVED: '2026-09-15' }
    })

    /** @type {Array<[string, (repository: SummaryLogRowStatesRepository) => Promise<unknown[]>]>} */
    const reads = [
      [
        'findWasteRecordStatesForSummaryLog',
        (repository) =>
          repository.findWasteRecordStatesForSummaryLog(
            DEFAULT_LEDGER_ID,
            fileId
          )
      ],
      [
        'findWasteRecordStatesInPeriod',
        (repository) =>
          repository.findWasteRecordStatesInPeriod(DEFAULT_LEDGER_ID, fileId, {
            dateFields: ['DATE_RECEIVED'],
            startDate: calendarDate('2026-09-01'),
            endDate: calendarDate('2026-09-30'),
            undated: {
              wasteRecordType: entry.wasteRecordType,
              dateField: 'DATE_RECEIVED'
            }
          })
      ],
      [
        'findRowStatesForSummaryLogFile',
        (repository) =>
          repository.findRowStatesForSummaryLogFile(
            organisationNumber,
            registrationNumber,
            fileId
          )
      ],
      [
        'findRowStatesInSummaryLog',
        (repository) =>
          repository.findRowStatesInSummaryLog(DEFAULT_LEDGER_ID, fileId, {
            wasteRecordType: entry.wasteRecordType,
            rowIds: [entry.rowId]
          })
      ],
      [
        'streamRowStatesForSummaryLogs',
        async (repository) => {
          const streamed = []
          for await (const rowState of repository.streamRowStatesForSummaryLogs(
            [fileId]
          )) {
            streamed.push(rowState)
          }
          return streamed
        }
      ],
      [
        'streamRowDataInSummaryLog',
        async (repository) => {
          const streamed = []
          for await (const row of repository.streamRowDataInSummaryLog(
            DEFAULT_LEDGER_ID,
            fileId,
            { wasteRecordType: entry.wasteRecordType, dataFields: [] }
          )) {
            streamed.push(row)
          }
          return streamed
        }
      ]
    ]

    it.for(reads)(
      '%s misses a written row state until the write has settled',
      async ([, read], { summaryLogRowStatesRepository, laggingStores }) => {
        const repository = summaryLogRowStatesRepository()

        await repository.upsertSummaryLogRowStates(
          DEFAULT_LEDGER_ID,
          [entry],
          fileId
        )
        expect(await read(repository)).toEqual([])

        await laggingStores.settled()
        expect(await read(repository)).toHaveLength(1)
      }
    )
  })
})
