import { describe, it, expect } from 'vitest'

import {
  LEDGER_EVENT_KIND,
  POOL,
  WASTE_BALANCE_TRANSFER_KIND,
  ZERO_BALANCE
} from '../repository/ledger-schema.js'
import {
  submitSummaryLog,
  createPrn,
  issuePrn,
  cancelPrnCreation,
  cancelIssuedPrn,
  acceptPrn,
  rejectPrn,
  PRN_COMMAND_STATUS,
  PRN_COMMAND_REJECTION,
  transferWasteBalance,
  WASTE_BALANCE_TRANSFER_REJECTION,
  WASTE_BALANCE_TRANSFER_STATUS
} from './commands.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'

describe('submitSummaryLog', () => {
  it('opens a ledger from zero on the first submission', () => {
    expect(
      submitSummaryLog(null, {
        summaryLogId: toSummaryLogFileId('log-1'),
        creditTotal: 150
      })
    ).toEqual([
      {
        kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
        payload: { summaryLogId: 'log-1', creditTotal: 150 },
        openingBalance: ZERO_BALANCE,
        closingBalance: { amount: 150, availableAmount: 150 }
      }
    ])
  })

  it('shifts the balance by the delta against the previous credit total', () => {
    const state = {
      balance: { amount: 150, availableAmount: 120 },
      creditTotal: 150,
      decemberCreditTotal: 0
    }

    expect(
      submitSummaryLog(state, {
        summaryLogId: toSummaryLogFileId('log-2'),
        creditTotal: 200
      })
    ).toEqual([
      {
        kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
        payload: { summaryLogId: 'log-2', creditTotal: 200 },
        openingBalance: { amount: 150, availableAmount: 120 },
        closingBalance: { amount: 200, availableAmount: 170 }
      }
    ])
  })

  it('lowers the balance when a resubmission reduces the credit total', () => {
    const state = {
      balance: { amount: 200, availableAmount: 170 },
      creditTotal: 200,
      decemberCreditTotal: 0
    }

    expect(
      submitSummaryLog(state, {
        summaryLogId: toSummaryLogFileId('log-3'),
        creditTotal: 150
      })
    ).toEqual([
      {
        kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
        payload: { summaryLogId: 'log-3', creditTotal: 150 },
        openingBalance: { amount: 200, availableAmount: 170 },
        closingBalance: { amount: 150, availableAmount: 120 }
      }
    ])
  })
})

describe('createPrn', () => {
  it('commits a prn-created event ringfencing the available balance', () => {
    expect(
      createPrn(
        { amount: 1000, availableAmount: 1000 },
        {
          prnId: 'prn-1',
          amount: 100
        }
      )
    ).toEqual({
      status: PRN_COMMAND_STATUS.COMMITTED,
      events: [
        {
          kind: LEDGER_EVENT_KIND.PRN_CREATED,
          payload: { prnId: 'prn-1', amount: 100 },
          openingBalance: { amount: 1000, availableAmount: 1000 },
          closingBalance: { amount: 1000, availableAmount: 900 }
        }
      ]
    })
  })

  it('commits when the tonnage equals the available balance exactly', () => {
    expect(
      createPrn(
        { amount: 500, availableAmount: 100 },
        {
          prnId: 'prn-1',
          amount: 100
        }
      )
    ).toEqual({
      status: PRN_COMMAND_STATUS.COMMITTED,
      events: [
        {
          kind: LEDGER_EVENT_KIND.PRN_CREATED,
          payload: { prnId: 'prn-1', amount: 100 },
          openingBalance: { amount: 500, availableAmount: 100 },
          closingBalance: { amount: 500, availableAmount: 0 }
        }
      ]
    })
  })

  it('rejects when the tonnage exceeds the available balance', () => {
    expect(
      createPrn(
        { amount: 500, availableAmount: 50 },
        {
          prnId: 'prn-1',
          amount: 100
        }
      )
    ).toMatchObject({
      status: PRN_COMMAND_STATUS.REJECTED,
      reason: PRN_COMMAND_REJECTION.INSUFFICIENT_AVAILABLE_BALANCE
    })
  })

  describe('drawing the December pool', () => {
    const openingWithDecember = {
      amount: 1000,
      availableAmount: 1000,
      decemberAmount: 300,
      decemberAvailableAmount: 300
    }

    it('checks and ringfences the December available amount, echoing the pool onto the event', () => {
      expect(
        createPrn(openingWithDecember, {
          prnId: 'prn-1',
          amount: 100,
          pool: POOL.DECEMBER
        })
      ).toEqual({
        status: PRN_COMMAND_STATUS.COMMITTED,
        events: [
          {
            kind: LEDGER_EVENT_KIND.PRN_CREATED,
            payload: { prnId: 'prn-1', amount: 100, pool: POOL.DECEMBER },
            openingBalance: openingWithDecember,
            closingBalance: {
              amount: 1000,
              availableAmount: 900,
              decemberAmount: 300,
              decemberAvailableAmount: 200
            }
          }
        ]
      })
    })

    it('rejects a December raise the December pool cannot cover, even when the total can', () => {
      expect(
        createPrn(
          {
            amount: 1000,
            availableAmount: 1000,
            decemberAmount: 50,
            decemberAvailableAmount: 50
          },
          { prnId: 'prn-1', amount: 100, pool: POOL.DECEMBER }
        )
      ).toMatchObject({
        status: PRN_COMMAND_STATUS.REJECTED,
        reason: PRN_COMMAND_REJECTION.INSUFFICIENT_AVAILABLE_BALANCE
      })
    })
  })

  describe('reserving December from a general raise', () => {
    // A general raise is capped at the derived non-December available
    // (availableAmount - decemberAvailableAmount), reserving December tonnage.
    const openingWithDecember = {
      amount: 1000,
      availableAmount: 1000,
      decemberAmount: 300,
      decemberAvailableAmount: 300
    }

    it('rejects a general raise above total available minus the December reserve', () => {
      expect(
        createPrn(openingWithDecember, { prnId: 'prn-1', amount: 701 })
      ).toMatchObject({
        status: PRN_COMMAND_STATUS.REJECTED,
        reason: PRN_COMMAND_REJECTION.INSUFFICIENT_AVAILABLE_BALANCE
      })
    })

    it('permits a general raise up to the reserve cap, leaving December untouched', () => {
      expect(
        createPrn(openingWithDecember, { prnId: 'prn-1', amount: 700 })
      ).toEqual({
        status: PRN_COMMAND_STATUS.COMMITTED,
        events: [
          {
            kind: LEDGER_EVENT_KIND.PRN_CREATED,
            payload: { prnId: 'prn-1', amount: 700 },
            openingBalance: openingWithDecember,
            closingBalance: {
              amount: 1000,
              availableAmount: 300,
              decemberAmount: 300,
              decemberAvailableAmount: 300
            }
          }
        ]
      })
    })
  })
})

describe('issuePrn', () => {
  it('commits a prn-issued event deducting the total balance', () => {
    expect(
      issuePrn(
        { amount: 1000, availableAmount: 900 },
        {
          prnId: 'prn-1',
          amount: 75
        }
      )
    ).toEqual({
      status: PRN_COMMAND_STATUS.COMMITTED,
      events: [
        {
          kind: LEDGER_EVENT_KIND.PRN_ISSUED,
          payload: { prnId: 'prn-1', amount: 75 },
          openingBalance: { amount: 1000, availableAmount: 900 },
          closingBalance: { amount: 925, availableAmount: 900 }
        }
      ]
    })
  })

  it('rejects when the tonnage exceeds the total balance', () => {
    expect(
      issuePrn(
        { amount: 50, availableAmount: 200 },
        {
          prnId: 'prn-1',
          amount: 100
        }
      )
    ).toMatchObject({
      status: PRN_COMMAND_STATUS.REJECTED,
      reason: PRN_COMMAND_REJECTION.INSUFFICIENT_TOTAL_BALANCE
    })
  })

  describe('drawing the December pool', () => {
    const openingWithDecember = {
      amount: 1000,
      availableAmount: 900,
      decemberAmount: 300,
      decemberAvailableAmount: 200
    }

    it('checks and deducts the December amount, echoing the pool onto the event', () => {
      expect(
        issuePrn(openingWithDecember, {
          prnId: 'prn-1',
          amount: 75,
          pool: POOL.DECEMBER
        })
      ).toEqual({
        status: PRN_COMMAND_STATUS.COMMITTED,
        events: [
          {
            kind: LEDGER_EVENT_KIND.PRN_ISSUED,
            payload: { prnId: 'prn-1', amount: 75, pool: POOL.DECEMBER },
            openingBalance: openingWithDecember,
            closingBalance: {
              amount: 925,
              availableAmount: 900,
              decemberAmount: 225,
              decemberAvailableAmount: 200
            }
          }
        ]
      })
    })

    it('rejects a December issue the December amount cannot cover, even when the total can', () => {
      expect(
        issuePrn(
          {
            amount: 1000,
            availableAmount: 1000,
            decemberAmount: 50,
            decemberAvailableAmount: 50
          },
          { prnId: 'prn-1', amount: 100, pool: POOL.DECEMBER }
        )
      ).toMatchObject({
        status: PRN_COMMAND_STATUS.REJECTED,
        reason: PRN_COMMAND_REJECTION.INSUFFICIENT_TOTAL_BALANCE
      })
    })
  })

  describe('reserving December from a general issue', () => {
    const openingWithDecember = {
      amount: 1000,
      availableAmount: 1000,
      decemberAmount: 300,
      decemberAvailableAmount: 300
    }

    it('rejects a general issue above total minus the December reserve', () => {
      expect(
        issuePrn(openingWithDecember, { prnId: 'prn-1', amount: 701 })
      ).toMatchObject({
        status: PRN_COMMAND_STATUS.REJECTED,
        reason: PRN_COMMAND_REJECTION.INSUFFICIENT_TOTAL_BALANCE
      })
    })

    it('permits a general issue up to the reserve cap, leaving December untouched', () => {
      expect(
        issuePrn(openingWithDecember, { prnId: 'prn-1', amount: 700 })
      ).toEqual({
        status: PRN_COMMAND_STATUS.COMMITTED,
        events: [
          {
            kind: LEDGER_EVENT_KIND.PRN_ISSUED,
            payload: { prnId: 'prn-1', amount: 700 },
            openingBalance: openingWithDecember,
            closingBalance: {
              amount: 300,
              availableAmount: 1000,
              decemberAmount: 300,
              decemberAvailableAmount: 300
            }
          }
        ]
      })
    })
  })
})

describe('limiting a raise to the combined available balance', () => {
  const rejectedFor = (reason, balanceCheck) => ({
    status: PRN_COMMAND_STATUS.REJECTED,
    reason,
    balanceCheck
  })

  it('rejects a December raise beyond the combined available balance when the non-December pool is negative', () => {
    expect(
      createPrn(
        {
          amount: -1,
          availableAmount: -1,
          decemberAmount: 10,
          decemberAvailableAmount: 10
        },
        { prnId: 'prn-1', amount: 10, pool: POOL.DECEMBER }
      )
    ).toEqual(
      rejectedFor(
        PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_AVAILABLE_BALANCE,
        {
          tonnage: 10,
          pool: POOL.DECEMBER,
          poolBalance: 10,
          combinedBalance: -1
        }
      )
    )
  })

  const negativeDecember = {
    amount: 15,
    availableAmount: 15,
    decemberAmount: -5,
    decemberAvailableAmount: -5
  }

  it('rejects a general raise beyond the combined available balance when the December pool is negative', () => {
    expect(createPrn(negativeDecember, { prnId: 'prn-1', amount: 18 })).toEqual(
      rejectedFor(
        PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_AVAILABLE_BALANCE,
        { tonnage: 18, poolBalance: 20, combinedBalance: 15 }
      )
    )
  })

  it('ringfences a general raise equal to the combined available balance', () => {
    expect(
      createPrn(negativeDecember, { prnId: 'prn-1', amount: 15 }).status
    ).toBe(PRN_COMMAND_STATUS.COMMITTED)
  })

  const sentOnDecember = {
    amount: 100,
    availableAmount: 100,
    decemberAmount: 300,
    decemberAvailableAmount: 300
  }

  it('rejects a December raise of sent-on December tonnage beyond the combined balance', () => {
    expect(
      createPrn(sentOnDecember, {
        prnId: 'prn-1',
        amount: 101,
        pool: POOL.DECEMBER
      })
    ).toEqual(
      rejectedFor(
        PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_AVAILABLE_BALANCE,
        {
          tonnage: 101,
          pool: POOL.DECEMBER,
          poolBalance: 300,
          combinedBalance: 100
        }
      )
    )
  })

  it('ringfences a December raise of sent-on December tonnage up to the combined balance', () => {
    expect(
      createPrn(sentOnDecember, {
        prnId: 'prn-1',
        amount: 100,
        pool: POOL.DECEMBER
      }).status
    ).toBe(PRN_COMMAND_STATUS.COMMITTED)
  })

  it('rejects with the pool reason when both are exceeded and the pool is lower', () => {
    expect(
      createPrn(
        {
          amount: 20,
          availableAmount: 20,
          decemberAmount: 5,
          decemberAvailableAmount: 5
        },
        { prnId: 'prn-1', amount: 30, pool: POOL.DECEMBER }
      )
    ).toEqual(
      rejectedFor(PRN_COMMAND_REJECTION.INSUFFICIENT_AVAILABLE_BALANCE, {
        tonnage: 30,
        pool: POOL.DECEMBER,
        poolBalance: 5,
        combinedBalance: 20
      })
    )
  })
})

describe('limiting an issue to the combined total balance', () => {
  const rejectedFor = (reason, balanceCheck) => ({
    status: PRN_COMMAND_STATUS.REJECTED,
    reason,
    balanceCheck
  })

  it('rejects a December issue beyond the combined total balance when the non-December pool is negative', () => {
    expect(
      issuePrn(
        {
          amount: -1,
          availableAmount: -1,
          decemberAmount: 10,
          decemberAvailableAmount: 10
        },
        { prnId: 'prn-1', amount: 10, pool: POOL.DECEMBER }
      )
    ).toEqual(
      rejectedFor(PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_TOTAL_BALANCE, {
        tonnage: 10,
        pool: POOL.DECEMBER,
        poolBalance: 10,
        combinedBalance: -1
      })
    )
  })

  const negativeDecember = {
    amount: 15,
    availableAmount: 15,
    decemberAmount: -5,
    decemberAvailableAmount: -5
  }

  it('rejects a general issue beyond the combined total balance when the December pool is negative', () => {
    expect(issuePrn(negativeDecember, { prnId: 'prn-1', amount: 18 })).toEqual(
      rejectedFor(PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_TOTAL_BALANCE, {
        tonnage: 18,
        poolBalance: 20,
        combinedBalance: 15
      })
    )
  })

  it('issues a general PRN equal to the combined total balance', () => {
    expect(
      issuePrn(negativeDecember, { prnId: 'prn-1', amount: 15 }).status
    ).toBe(PRN_COMMAND_STATUS.COMMITTED)
  })
})

describe('cancelPrnCreation', () => {
  it('commits a prn-creation-cancelled event crediting the available balance', () => {
    expect(
      cancelPrnCreation(
        { amount: 1000, availableAmount: 925 },
        {
          prnId: 'prn-1',
          amount: 75
        }
      )
    ).toEqual({
      status: PRN_COMMAND_STATUS.COMMITTED,
      events: [
        {
          kind: LEDGER_EVENT_KIND.PRN_CREATION_CANCELLED,
          payload: { prnId: 'prn-1', amount: 75 },
          openingBalance: { amount: 1000, availableAmount: 925 },
          closingBalance: { amount: 1000, availableAmount: 1000 }
        }
      ]
    })
  })
})

describe('cancelIssuedPrn', () => {
  it('commits a prn-cancelled-after-issue event crediting both balances', () => {
    expect(
      cancelIssuedPrn(
        { amount: 440, availableAmount: 940 },
        {
          prnId: 'prn-1',
          amount: 60
        }
      )
    ).toEqual({
      status: PRN_COMMAND_STATUS.COMMITTED,
      events: [
        {
          kind: LEDGER_EVENT_KIND.PRN_CANCELLED_AFTER_ISSUE,
          payload: { prnId: 'prn-1', amount: 60 },
          openingBalance: { amount: 440, availableAmount: 940 },
          closingBalance: { amount: 500, availableAmount: 1000 }
        }
      ]
    })
  })
})

describe('acceptPrn', () => {
  it('commits a prn-accepted event leaving the balance unchanged', () => {
    expect(
      acceptPrn(
        { amount: 500, availableAmount: 400 },
        {
          prnId: 'prn-1',
          amount: 50
        }
      )
    ).toEqual({
      status: PRN_COMMAND_STATUS.COMMITTED,
      events: [
        {
          kind: LEDGER_EVENT_KIND.PRN_ACCEPTED,
          payload: { prnId: 'prn-1', amount: 50 },
          openingBalance: { amount: 500, availableAmount: 400 },
          closingBalance: { amount: 500, availableAmount: 400 }
        }
      ]
    })
  })
})

describe('rejectPrn', () => {
  it('commits a prn-rejected event leaving the balance unchanged', () => {
    expect(
      rejectPrn(
        { amount: 500, availableAmount: 400 },
        {
          prnId: 'prn-1',
          amount: 50
        }
      )
    ).toEqual({
      status: PRN_COMMAND_STATUS.COMMITTED,
      events: [
        {
          kind: LEDGER_EVENT_KIND.PRN_REJECTED,
          payload: { prnId: 'prn-1', amount: 50 },
          openingBalance: { amount: 500, availableAmount: 400 },
          closingBalance: { amount: 500, availableAmount: 400 }
        }
      ]
    })
  })
})

describe('transferWasteBalance', () => {
  const DECEMBER_PART_TONNE = WASTE_BALANCE_TRANSFER_KIND.DECEMBER_PART_TONNE

  const balanceWithDecemberPartTonne = {
    amount: 500.35,
    availableAmount: 500.35,
    decemberAmount: 120.25,
    decemberAvailableAmount: 120.25
  }

  /**
   * The balance a ledger closes at after the summary logs and transfers given,
   * in order, folding each decision as the service does.
   *
   * @param {Array<{ creditTotal: number, decemberCreditTotal: number } | { transfer: number }>} steps
   */
  const balanceAfter = (steps) =>
    steps.reduce(
      /**
       * @param {import('./commands.js').LedgerState} state
       * @param {(typeof steps)[number]} step
       * @param {number} index
       */
      (state, step, index) => {
        if ('transfer' in step) {
          const decision = transferWasteBalance(state.balance, {
            kind: DECEMBER_PART_TONNE,
            tonnage: step.transfer
          })
          if (decision.status !== WASTE_BALANCE_TRANSFER_STATUS.COMMITTED) {
            throw new Error(`transfer ${index} was rejected`)
          }
          return { ...state, balance: decision.events[0].closingBalance }
        }
        const [event] = submitSummaryLog(state, {
          summaryLogId: toSummaryLogFileId(`log-${index}`),
          ...step
        })
        return {
          balance: event.closingBalance,
          creditTotal: step.creditTotal,
          decemberCreditTotal: step.decemberCreditTotal
        }
      },
      { balance: ZERO_BALANCE, creditTotal: 0, decemberCreditTotal: 0 }
    ).balance

  it('commits the December part-tonne into the general pool, leaving the totals', () => {
    expect(
      transferWasteBalance(balanceWithDecemberPartTonne, {
        kind: DECEMBER_PART_TONNE,
        tonnage: 0.25
      })
    ).toEqual({
      status: WASTE_BALANCE_TRANSFER_STATUS.COMMITTED,
      transfer: {
        transferKind: DECEMBER_PART_TONNE,
        amount: 0.25,
        fromPool: POOL.DECEMBER,
        toPool: POOL.GENERAL
      },
      events: [
        {
          kind: LEDGER_EVENT_KIND.WASTE_BALANCE_TRANSFERRED,
          payload: {
            transferKind: DECEMBER_PART_TONNE,
            amount: 0.25,
            fromPool: POOL.DECEMBER,
            toPool: POOL.GENERAL
          },
          openingBalance: balanceWithDecemberPartTonne,
          closingBalance: {
            amount: 500.35,
            availableAmount: 500.35,
            decemberAmount: 120,
            decemberAvailableAmount: 120
          }
        }
      ]
    })
  })

  it('moves the part-tonne out of a December pool a pending PRN holds back from', () => {
    const decision = transferWasteBalance(
      {
        amount: 515.35,
        availableAmount: 500.35,
        decemberAmount: 135.25,
        decemberAvailableAmount: 120.25
      },
      { kind: DECEMBER_PART_TONNE, tonnage: 0.25 }
    )

    expect(decision).toMatchObject({
      status: WASTE_BALANCE_TRANSFER_STATUS.COMMITTED,
      events: [
        {
          closingBalance: {
            amount: 515.35,
            availableAmount: 500.35,
            decemberAmount: 135,
            decemberAvailableAmount: 120
          }
        }
      ]
    })
  })

  it.each([
    {
      case: 'a whole December pool',
      balance: {
        ...balanceWithDecemberPartTonne,
        decemberAmount: 120,
        decemberAvailableAmount: 120
      }
    },
    {
      case: 'a December pool below zero',
      balance: {
        ...balanceWithDecemberPartTonne,
        decemberAmount: -0.55,
        decemberAvailableAmount: -0.55
      }
    },
    {
      case: 'a balance with no December portion',
      balance: { amount: 500.35, availableAmount: 500.35 }
    },
    { case: 'an empty ledger', balance: ZERO_BALANCE }
  ])('rejects a December part-tonne transfer from $case', ({ balance }) => {
    expect(
      transferWasteBalance(balance, {
        kind: DECEMBER_PART_TONNE,
        tonnage: 0.25
      })
    ).toEqual({
      status: WASTE_BALANCE_TRANSFER_STATUS.REJECTED,
      reason: WASTE_BALANCE_TRANSFER_REJECTION.NOTHING_TO_TRANSFER,
      amount: 0
    })
  })

  it.each([0.26, 0.2, 1.25])(
    'rejects a tonnage of %s when the December part-tonne is 0.25',
    (tonnage) => {
      expect(
        transferWasteBalance(balanceWithDecemberPartTonne, {
          kind: DECEMBER_PART_TONNE,
          tonnage
        })
      ).toEqual({
        status: WASTE_BALANCE_TRANSFER_STATUS.REJECTED,
        reason: WASTE_BALANCE_TRANSFER_REJECTION.PART_TONNE_MISMATCH,
        amount: 0.25
      })
    }
  )

  describe('across later summary logs', () => {
    it('keeps the transfer when a resubmission credits the same December total', () => {
      expect(
        balanceAfter([
          { creditTotal: 500.35, decemberCreditTotal: 120.25 },
          { transfer: 0.25 },
          { creditTotal: 502.35, decemberCreditTotal: 120.25 }
        ])
      ).toEqual({
        amount: 502.35,
        availableAmount: 502.35,
        decemberAmount: 120,
        decemberAvailableAmount: 120
      })
    })

    it('offers a new part-tonne when a resubmission adds December tonnage', () => {
      const balance = balanceAfter([
        { creditTotal: 500.35, decemberCreditTotal: 120.25 },
        { transfer: 0.25 },
        { creditTotal: 505.65, decemberCreditTotal: 123.55 }
      ])

      expect(balance.decemberAvailableAmount).toBe(123.3)
      expect(
        transferWasteBalance(balance, {
          kind: DECEMBER_PART_TONNE,
          tonnage: 0.3
        })
      ).toMatchObject({ status: WASTE_BALANCE_TRANSFER_STATUS.COMMITTED })
    })

    it('leaves December below zero when a resubmission re-dates the December loads, and caps a raise at the combined balance', () => {
      const balance = balanceAfter([
        { creditTotal: 500.35, decemberCreditTotal: 120.25 },
        { transfer: 0.25 },
        { creditTotal: 505.65, decemberCreditTotal: 123.55 },
        { transfer: 0.3 },
        { creditTotal: 505.65, decemberCreditTotal: 0 }
      ])

      expect(balance).toEqual({
        amount: 505.65,
        availableAmount: 505.65,
        decemberAmount: -0.55,
        decemberAvailableAmount: -0.55
      })
      expect(
        createPrn(balance, { prnId: 'prn-1', amount: 506, pool: POOL.GENERAL })
      ).toMatchObject({
        status: PRN_COMMAND_STATUS.REJECTED,
        reason: PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_AVAILABLE_BALANCE
      })
      expect(
        createPrn(balance, { prnId: 'prn-1', amount: 505, pool: POOL.GENERAL })
      ).toMatchObject({ status: PRN_COMMAND_STATUS.COMMITTED })
    })

    it('leaves December below zero when a resubmission deletes the December loads, and caps a raise at the combined balance', () => {
      const balance = balanceAfter([
        { creditTotal: 500.35, decemberCreditTotal: 120.25 },
        { transfer: 0.25 },
        { creditTotal: 505.65, decemberCreditTotal: 123.55 },
        { transfer: 0.3 },
        { creditTotal: 382.1, decemberCreditTotal: 0 }
      ])

      expect(balance).toEqual({
        amount: 382.1,
        availableAmount: 382.1,
        decemberAmount: -0.55,
        decemberAvailableAmount: -0.55
      })
      expect(
        createPrn(balance, { prnId: 'prn-1', amount: 383, pool: POOL.GENERAL })
      ).toMatchObject({
        status: PRN_COMMAND_STATUS.REJECTED,
        reason: PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_AVAILABLE_BALANCE
      })
    })
  })
})
