import { describe, it, expect } from 'vitest'

import { POOL } from '../repository/ledger-schema.js'
import {
  EXCEEDED_BALANCE,
  availableForPool,
  amountForPool,
  balanceExceededBy
} from './pool-balances.js'

describe('availableForPool', () => {
  const balance = {
    amount: 1000,
    availableAmount: 800,
    decemberAmount: 300,
    decemberAvailableAmount: 250
  }

  it('draws the December available amount for a December raise', () => {
    expect(availableForPool(balance, POOL.DECEMBER)).toBe(250)
  })

  it('draws the derived non-December available for a general raise, reserving December', () => {
    expect(availableForPool(balance, POOL.GENERAL)).toBe(550)
  })

  it('treats absent December fields as zero, so a general balance is unchanged', () => {
    expect(
      availableForPool({ amount: 500, availableAmount: 400 }, POOL.GENERAL)
    ).toBe(400)
  })

  it('resolves the December pool to zero when a balance carries none', () => {
    expect(
      availableForPool({ amount: 500, availableAmount: 400 }, POOL.DECEMBER)
    ).toBe(0)
  })
})

describe('amountForPool', () => {
  const balance = {
    amount: 1000,
    availableAmount: 800,
    decemberAmount: 300,
    decemberAvailableAmount: 250
  }

  it('draws the December amount for a December issue', () => {
    expect(amountForPool(balance, POOL.DECEMBER)).toBe(300)
  })

  it('draws the derived non-December amount for a general issue', () => {
    expect(amountForPool(balance, POOL.GENERAL)).toBe(700)
  })

  it('treats absent December fields as zero', () => {
    expect(
      amountForPool({ amount: 500, availableAmount: 400 }, POOL.GENERAL)
    ).toBe(500)
  })

  it('resolves the December pool to zero when a balance carries none', () => {
    expect(
      amountForPool({ amount: 500, availableAmount: 400 }, POOL.DECEMBER)
    ).toBe(0)
  })
})

describe('balanceExceededBy', () => {
  it.each([
    ['below both', { tonnage: 5, poolBalance: 10, combinedBalance: 20 }],
    [
      'equal to the lower, the combined',
      { tonnage: 15, poolBalance: 20, combinedBalance: 15 }
    ],
    [
      'equal to the lower, the pool',
      { tonnage: 10, poolBalance: 10, combinedBalance: 20 }
    ]
  ])('names no balance when the tonnage is %s', (_case, check) => {
    expect(balanceExceededBy(check)).toBeUndefined()
  })

  it.each([
    [
      'the story example: December 10t, combined -1t',
      { tonnage: 10, poolBalance: 10, combinedBalance: -1 },
      EXCEEDED_BALANCE.COMBINED
    ],
    [
      'one over the combined balance',
      { tonnage: 16, poolBalance: 20, combinedBalance: 15 },
      EXCEEDED_BALANCE.COMBINED
    ],
    [
      'both exceeded, the pool lower',
      { tonnage: 30, poolBalance: 5, combinedBalance: 20 },
      EXCEEDED_BALANCE.POOL
    ],
    [
      'one over the pool',
      { tonnage: 11, poolBalance: 10, combinedBalance: 20 },
      EXCEEDED_BALANCE.POOL
    ],
    [
      'the two equal, as with no December portion',
      { tonnage: 101, poolBalance: 100, combinedBalance: 100 },
      EXCEEDED_BALANCE.POOL
    ]
  ])('names the lower balance as exceeded: %s', (_case, check, expected) => {
    expect(balanceExceededBy(check)).toBe(expected)
  })
})
