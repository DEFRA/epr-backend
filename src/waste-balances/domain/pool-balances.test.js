import { describe, it, expect } from 'vitest'

import { POOL } from '../repository/ledger-schema.js'
import {
  EXCEEDED_BALANCE,
  availableForPool,
  amountForPool,
  exceededAvailableWasteBalance,
  exceededTotalWasteBalance,
  isEnoughTotalWasteBalance,
  isEnoughWasteBalanceAvailable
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

const storyExample = {
  amount: -1,
  availableAmount: -1,
  decemberAmount: 10,
  decemberAvailableAmount: 10
}
const negativeDecember = {
  amount: 15,
  availableAmount: 15,
  decemberAmount: -5,
  decemberAvailableAmount: -5
}
const bothPoolsPositive = {
  amount: 1000,
  availableAmount: 1000,
  decemberAmount: 300,
  decemberAvailableAmount: 300
}
const noDecemberPortion = { amount: 100, availableAmount: 100 }

describe('isEnoughWasteBalanceAvailable', () => {
  it.each([
    ['the story example, December', storyExample, POOL.DECEMBER, 1, false],
    [
      'a negative December pool, general',
      negativeDecember,
      POOL.GENERAL,
      15,
      true
    ],
    [
      'a negative December pool, general',
      negativeDecember,
      POOL.GENERAL,
      16,
      false
    ],
    [
      'both pools positive, general',
      bothPoolsPositive,
      POOL.GENERAL,
      700,
      true
    ],
    [
      'both pools positive, general',
      bothPoolsPositive,
      POOL.GENERAL,
      701,
      false
    ],
    [
      'both pools positive, December',
      bothPoolsPositive,
      POOL.DECEMBER,
      300,
      true
    ],
    [
      'both pools positive, December',
      bothPoolsPositive,
      POOL.DECEMBER,
      301,
      false
    ],
    [
      'no December portion, general',
      noDecemberPortion,
      POOL.GENERAL,
      100,
      true
    ],
    [
      'no December portion, general',
      noDecemberPortion,
      POOL.GENERAL,
      101,
      false
    ]
  ])(
    'has enough available waste balance up to the lower of the pool and the combined balance: %s, %i t',
    (_case, balance, pool, tonnage, expected) => {
      expect(isEnoughWasteBalanceAvailable(balance, pool, tonnage)).toBe(
        expected
      )
    }
  )
})

describe('exceededAvailableWasteBalance', () => {
  it.each([
    ['the story example, December', storyExample, POOL.DECEMBER],
    ['a negative December pool, general', negativeDecember, POOL.GENERAL]
  ])(
    'names the combined balance as exceeded when it is lower than the pool: %s',
    (_case, balance, pool) => {
      expect(exceededAvailableWasteBalance(balance, pool)).toBe(
        EXCEEDED_BALANCE.COMBINED
      )
    }
  )

  it.each([
    ['both pools positive, general', bothPoolsPositive, POOL.GENERAL],
    ['both pools positive, December', bothPoolsPositive, POOL.DECEMBER],
    ['no December portion, general', noDecemberPortion, POOL.GENERAL]
  ])(
    'names the pool as exceeded when the pool is lower or equal: %s',
    (_case, balance, pool) => {
      expect(exceededAvailableWasteBalance(balance, pool)).toBe(
        EXCEEDED_BALANCE.POOL
      )
    }
  )
})

describe('isEnoughTotalWasteBalance', () => {
  it.each([
    ['the story example, December', storyExample, POOL.DECEMBER, 1, false],
    [
      'a negative December pool, general',
      negativeDecember,
      POOL.GENERAL,
      15,
      true
    ],
    [
      'a negative December pool, general',
      negativeDecember,
      POOL.GENERAL,
      16,
      false
    ],
    [
      'both pools positive, general',
      bothPoolsPositive,
      POOL.GENERAL,
      700,
      true
    ],
    [
      'both pools positive, general',
      bothPoolsPositive,
      POOL.GENERAL,
      701,
      false
    ],
    [
      'both pools positive, December',
      bothPoolsPositive,
      POOL.DECEMBER,
      300,
      true
    ],
    [
      'both pools positive, December',
      bothPoolsPositive,
      POOL.DECEMBER,
      301,
      false
    ],
    [
      'no December portion, general',
      noDecemberPortion,
      POOL.GENERAL,
      100,
      true
    ],
    [
      'no December portion, general',
      noDecemberPortion,
      POOL.GENERAL,
      101,
      false
    ]
  ])(
    'has enough total waste balance up to the lower of the pool and the combined balance: %s, %i t',
    (_case, balance, pool, tonnage, expected) => {
      expect(isEnoughTotalWasteBalance(balance, pool, tonnage)).toBe(expected)
    }
  )
})

describe('exceededTotalWasteBalance', () => {
  it.each([
    ['the story example, December', storyExample, POOL.DECEMBER],
    ['a negative December pool, general', negativeDecember, POOL.GENERAL]
  ])(
    'names the combined total balance as exceeded when it is lower than the pool: %s',
    (_case, balance, pool) => {
      expect(exceededTotalWasteBalance(balance, pool)).toBe(
        EXCEEDED_BALANCE.COMBINED
      )
    }
  )

  it.each([
    ['both pools positive, general', bothPoolsPositive, POOL.GENERAL],
    ['both pools positive, December', bothPoolsPositive, POOL.DECEMBER],
    ['no December portion, general', noDecemberPortion, POOL.GENERAL]
  ])(
    "names the pool as exceeded when the pool's total is lower or equal: %s",
    (_case, balance, pool) => {
      expect(exceededTotalWasteBalance(balance, pool)).toBe(
        EXCEEDED_BALANCE.POOL
      )
    }
  )
})
