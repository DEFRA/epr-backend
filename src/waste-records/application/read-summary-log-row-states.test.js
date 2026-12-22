import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { describe, it, expect } from 'vitest'

import { ROW_OUTCOME } from '#summary-logs/domain/table-schemas/validation-pipeline.js'
import { WASTE_RECORD_TYPE } from '#waste-records/domain/model.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/repository/inmemory.js'
import {
  createInMemoryLedgerRepository,
  buildLedgerEvent
} from '#waste-balances/test-support.js'
import {
  buildSummaryLogRowStateEntry,
  DEFAULT_LEDGER_ID,
  anotherOrganisationNumber,
  seedSummaryLogRowStates
} from '#waste-records/repository/test-data.js'
import { partialMock } from '#test/type-helpers.js'
import {
  latestSubmittedSummaryLogRowStates,
  summaryLogRowStatesForLedger
} from './read-summary-log-row-states.js'
import { latestSubmittedSummaryLog } from '#waste-balances/index.js'

/**
 * @import { LedgerEvent } from '#waste-balances/index.js'
 */

/**
 * @param {number} number
 * @param {string} summaryLogId
 * @param {Date} [submittedAt]
 * @returns {LedgerEvent}
 */
const submissionEvent = (number, summaryLogId, submittedAt) =>
  partialMock(
    buildLedgerEvent({
      number,
      payload: { summaryLogId, creditTotal: number * 10 },
      ...(submittedAt && { createdAt: submittedAt })
    })
  )

const registration = DEFAULT_LEDGER_ID

describe('summaryLogRowStatesForLedger', () => {
  it('returns an empty array when the stream has no submission', async () => {
    const states = await summaryLogRowStatesForLedger({
      ledgerRepository: createInMemoryLedgerRepository()(),
      latestSubmittedSummaryLog,
      summaryLogRowStatesRepository:
        createInMemorySummaryLogRowStatesRepository()(),
      ...registration
    })

    expect(states).toEqual([])
  })

  it('returns the full committed snapshot at the head submission', async () => {
    const laggingStores = createLaggingStores()
    const summaryLogRowStatesRepository =
      createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()
    await seedSummaryLogRowStates(
      summaryLogRowStatesRepository,
      laggingStores,
      DEFAULT_LEDGER_ID,
      [
        buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 10 } }),
        buildSummaryLogRowStateEntry({ rowId: 'row-2', data: { tonnage: 20 } })
      ],
      'log-1'
    )
    await seedSummaryLogRowStates(
      summaryLogRowStatesRepository,
      laggingStores,
      DEFAULT_LEDGER_ID,
      [
        buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 99 } }),
        buildSummaryLogRowStateEntry({ rowId: 'row-2', data: { tonnage: 20 } })
      ],
      'log-2'
    )

    const ledgerRepository = createInMemoryLedgerRepository([
      submissionEvent(1, 'log-1'),
      submissionEvent(2, 'log-2')
    ])()

    const states = await summaryLogRowStatesForLedger({
      ledgerRepository,
      latestSubmittedSummaryLog,
      summaryLogRowStatesRepository,
      ...registration
    })

    const dataByRowId = Object.fromEntries(
      states.map((state) => [state.rowId, state.data])
    )
    expect(dataByRowId).toEqual({
      'row-1': { tonnage: 99 },
      'row-2': { tonnage: 20 }
    })
  })

  it('reads the row states of its own ledger when another ledger shares the summary log id', async () => {
    const laggingStores = createLaggingStores()
    const summaryLogRowStatesRepository =
      createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()
    await seedSummaryLogRowStates(
      summaryLogRowStatesRepository,
      laggingStores,
      DEFAULT_LEDGER_ID,
      [buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 10 } })],
      'log-1'
    )
    await seedSummaryLogRowStates(
      summaryLogRowStatesRepository,
      laggingStores,
      { ...DEFAULT_LEDGER_ID, organisationNumber: anotherOrganisationNumber() },
      [buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 20 } })],
      'log-1'
    )
    const ledgerRepository = createInMemoryLedgerRepository([
      submissionEvent(1, 'log-1')
    ])()

    const states = await summaryLogRowStatesForLedger({
      ledgerRepository,
      latestSubmittedSummaryLog,
      summaryLogRowStatesRepository,
      ...registration
    })

    expect(states).toEqual([
      expect.objectContaining({ rowId: 'row-1', data: { tonnage: 10 } })
    ])
  })

  it('projects to domain content, keeping the template the row reported under and dropping storage id, membership and ledger identity', async () => {
    const laggingStores = createLaggingStores()
    const summaryLogRowStatesRepository =
      createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()
    await seedSummaryLogRowStates(
      summaryLogRowStatesRepository,
      laggingStores,
      DEFAULT_LEDGER_ID,
      [buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 10 } })],
      'log-1'
    )
    const ledgerRepository = createInMemoryLedgerRepository([
      submissionEvent(1, 'log-1')
    ])()

    const [state] = await summaryLogRowStatesForLedger({
      ledgerRepository,
      latestSubmittedSummaryLog,
      summaryLogRowStatesRepository,
      ...registration
    })

    expect(state).toEqual({
      rowId: 'row-1',
      wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
      processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
      data: { tonnage: 10 },
      classification: {
        outcome: ROW_OUTCOME.INCLUDED,
        reasons: [],
        transactionAmount: 10
      }
    })
  })
})

describe('latestSubmittedSummaryLogRowStates', () => {
  it('returns null when the stream has no submission', async () => {
    const previousSubmission = await latestSubmittedSummaryLogRowStates({
      ledgerRepository: createInMemoryLedgerRepository()(),
      latestSubmittedSummaryLog,
      summaryLogRowStatesRepository:
        createInMemorySummaryLogRowStatesRepository()(),
      ...registration
    })

    expect(previousSubmission).toBeNull()
  })

  it('names the latest submitted summary log with when it was submitted and its row states', async () => {
    const laggingStores = createLaggingStores()
    const summaryLogRowStatesRepository =
      createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()
    await seedSummaryLogRowStates(
      summaryLogRowStatesRepository,
      laggingStores,
      DEFAULT_LEDGER_ID,
      [buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 10 } })],
      'log-1'
    )
    await seedSummaryLogRowStates(
      summaryLogRowStatesRepository,
      laggingStores,
      DEFAULT_LEDGER_ID,
      [
        buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 99 } }),
        buildSummaryLogRowStateEntry({ rowId: 'row-2', data: { tonnage: 20 } })
      ],
      'log-2'
    )

    const submittedAt = new Date('2026-02-20T09:30:00.000Z')
    const ledgerRepository = createInMemoryLedgerRepository([
      submissionEvent(1, 'log-1', new Date('2026-01-15T10:00:00.000Z')),
      submissionEvent(2, 'log-2', submittedAt)
    ])()

    const previousSubmission = await latestSubmittedSummaryLogRowStates({
      ledgerRepository,
      latestSubmittedSummaryLog,
      summaryLogRowStatesRepository,
      ...registration
    })

    expect(previousSubmission?.summaryLog).toEqual({
      summaryLogId: 'log-2',
      submittedAt,
      number: 2
    })

    const dataByRowId = Object.fromEntries(
      (previousSubmission?.wasteRecordStates ?? []).map((state) => [
        state.rowId,
        state.data
      ])
    )
    expect(dataByRowId).toEqual({
      'row-1': { tonnage: 99 },
      'row-2': { tonnage: 20 }
    })
  })
})
