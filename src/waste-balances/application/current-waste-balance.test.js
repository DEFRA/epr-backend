import { describe, it, expect } from 'vitest'

import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { createInMemoryLedgerRepository } from '../repository/ledger-inmemory.js'
import { LEDGER_EVENT_KIND } from '../repository/ledger-schema.js'
import {
  buildLedgerEvent,
  buildLedgerId,
  seedLedgerEvents
} from '../repository/ledger-test-helpers.js'
import { currentWasteBalance } from './current-waste-balance.js'

const ledgerId = buildLedgerId()

const submissionEvent = (number, creditTotal) =>
  buildLedgerEvent({
    number,
    kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
    payload: { summaryLogId: `log-${number}`, creditTotal },
    closingBalance: { amount: creditTotal, availableAmount: creditTotal }
  })

const prnCreatedEvent = (number, amount, closingBalance) =>
  buildLedgerEvent({
    number,
    kind: LEDGER_EVENT_KIND.PRN_CREATED,
    payload: { prnId: 'prn-1', amount },
    closingBalance
  })

/**
 * A ledger holding the given events, all of them readable.
 *
 * @param {import('../repository/ledger-schema.js').LedgerEventInsert[]} events
 */
const ledgerHolding = async (events) => {
  const laggingStores = createLaggingStores()
  const repository = createInMemoryLedgerRepository([], laggingStores)()
  await seedLedgerEvents(repository, laggingStores, events)
  return repository
}

describe('currentWasteBalance', () => {
  it('returns null for an empty ledger', async () => {
    const repository = createInMemoryLedgerRepository()()

    expect(await currentWasteBalance(repository, ledgerId)).toBeNull()
  })

  it('resolves balance, head, and credit total from the ledger', async () => {
    const repository = await ledgerHolding([
      submissionEvent(1, 1000),
      prnCreatedEvent(2, 300, { amount: 1000, availableAmount: 700 })
    ])

    const balance = await currentWasteBalance(repository, ledgerId)

    expect(balance).toEqual({
      ...ledgerId,
      amount: 1000,
      availableAmount: 700,
      eventNumber: 2,
      creditTotal: 1000,
      decemberCreditTotal: 0
    })
  })

  it('surfaces the December portion and its credit total when the balance carries one', async () => {
    const repository = await ledgerHolding([
      buildLedgerEvent({
        number: 1,
        kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
        payload: {
          summaryLogId: 'log-1',
          creditTotal: 1000,
          decemberCreditTotal: 250
        },
        closingBalance: {
          amount: 1000,
          availableAmount: 1000,
          decemberAmount: 250,
          decemberAvailableAmount: 250
        }
      })
    ])

    const balance = await currentWasteBalance(repository, ledgerId)

    expect(balance?.decemberAmount).toBe(250)
    expect(balance?.decemberAvailableAmount).toBe(250)
    expect(balance?.decemberCreditTotal).toBe(250)
  })

  it('carries the latest credit total when several submissions precede a PRN', async () => {
    const repository = await ledgerHolding([
      submissionEvent(1, 1000),
      submissionEvent(2, 2500)
    ])

    const balance = await currentWasteBalance(repository, ledgerId)

    expect(balance?.creditTotal).toBe(2500)
    expect(balance?.eventNumber).toBe(2)
  })

  it('keeps the credit-total base at the latest submission when a PRN follows', async () => {
    const repository = await ledgerHolding([
      submissionEvent(1, 1000),
      prnCreatedEvent(2, 300, { amount: 1000, availableAmount: 700 })
    ])

    const balance = await currentWasteBalance(repository, ledgerId)

    expect(balance?.creditTotal).toBe(1000)
  })

  it('reports a zero credit total for a ledgerId with no submission event', async () => {
    const repository = await ledgerHolding([
      buildLedgerEvent({
        number: 1,
        kind: LEDGER_EVENT_KIND.PRN_CREATED,
        payload: { prnId: 'prn-1', amount: 0 },
        closingBalance: { amount: 0, availableAmount: 0 }
      })
    ])

    const balance = await currentWasteBalance(repository, ledgerId)

    expect(balance?.creditTotal).toBe(0)
  })
})
