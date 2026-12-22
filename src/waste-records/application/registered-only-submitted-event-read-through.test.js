import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { describe, it, expect } from 'vitest'

import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/repository/inmemory.js'
import {
  createWasteBalanceService,
  latestSubmittedSummaryLog
} from '#waste-balances/index.js'
import {
  createInMemoryLedgerRepository,
  buildLedgerEvent
} from '#waste-balances/test-support.js'
import {
  buildSummaryLogRowStateEntry,
  DEFAULT_LEDGER_ID,
  seedSummaryLogRowStates
} from '#waste-records/repository/test-data.js'
import { partialMock } from '#test/type-helpers.js'

import { summaryLogRowStatesForLedger } from './read-summary-log-row-states.js'

/**
 * The reg-only summary-log submitted event migration closes the gap where
 * registered-only (null-accreditation) submissions wrote row states the read
 * model could not return. These tests pin the closure end-to-end and guard
 * against the event — a zero-delta balance event — surfacing a spurious balance.
 */

const registeredOnlyLedgerId = {
  ...DEFAULT_LEDGER_ID,
  accreditationNumber: null
}
const createdBy = { id: 'system', name: 'backfill' }

/** @param {string} summaryLogId */
const repositoryHoldingMembership = async (summaryLogId) => {
  const laggingStores = createLaggingStores()
  const summaryLogRowStatesRepository =
    createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()
  await seedSummaryLogRowStates(
    summaryLogRowStatesRepository,
    laggingStores,
    registeredOnlyLedgerId,
    [buildSummaryLogRowStateEntry({ rowId: 'row-1', data: { tonnage: 10 } })],
    summaryLogId
  )
  return summaryLogRowStatesRepository
}

const emitRegOnlyEvent = (ledgerRepository, summaryLogId) =>
  createWasteBalanceService(ledgerRepository).commitSummaryLogSubmittedEvent(
    registeredOnlyLedgerId,
    { summaryLogId, creditTotal: 0 },
    createdBy
  )

describe('registered-only summary-log submitted event — read-through', () => {
  it('returns nothing for the registered-only ledger before an event exists (the gap)', async () => {
    const summaryLogRowStatesRepository =
      await repositoryHoldingMembership('log-1')

    const states = await summaryLogRowStatesForLedger({
      ledgerRepository: createInMemoryLedgerRepository()(),
      latestSubmittedSummaryLog,
      summaryLogRowStatesRepository,
      ...registeredOnlyLedgerId
    })

    expect(states).toEqual([])
  })

  it('returns the membership once the reg-only event is emitted (gap closed)', async () => {
    const summaryLogRowStatesRepository =
      await repositoryHoldingMembership('log-1')
    const laggingStores = createLaggingStores()
    const ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()

    await emitRegOnlyEvent(ledgerRepository, 'log-1')
    await laggingStores.settled()

    const states = await summaryLogRowStatesForLedger({
      ledgerRepository,
      latestSubmittedSummaryLog,
      summaryLogRowStatesRepository,
      ...registeredOnlyLedgerId
    })

    expect(states.map((s) => s.rowId)).toEqual(['row-1'])
    expect(states[0].data).toEqual({ tonnage: 10 })
  })
})

describe('registered-only summary-log submitted event — balance neutrality', () => {
  it('leaves the registered-only ledger with a zero balance', async () => {
    const laggingStores = createLaggingStores()
    const ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()

    await emitRegOnlyEvent(ledgerRepository, 'log-1')
    await laggingStores.settled()

    const balance = await createWasteBalanceService(
      ledgerRepository
    ).currentBalance(registeredOnlyLedgerId)
    expect(balance).toMatchObject({ amount: 0, availableAmount: 0 })
  })

  it('does not touch an accredited balance in the same registration', async () => {
    const ledgerRepository = createInMemoryLedgerRepository([
      partialMock(
        buildLedgerEvent({
          number: 1,
          payload: { summaryLogId: 'log-acc', creditTotal: 50 },
          closingBalance: { amount: 50, availableAmount: 50 }
        })
      )
    ])()

    await emitRegOnlyEvent(ledgerRepository, 'log-1')

    const accreditedBalance =
      await createWasteBalanceService(ledgerRepository).currentBalance(
        DEFAULT_LEDGER_ID
      )
    expect(accreditedBalance).toMatchObject({ amount: 50, availableAmount: 50 })
  })
})
