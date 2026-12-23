import { subtract, toDecimal, toNumber } from '#common/helpers/decimal-utils.js'

import { POOL } from '../repository/ledger-schema.js'

/**
 * The pool arithmetic a PRN raise and issue are bounded by (ADR-0049), stated
 * once so the create route's point-in-time pre-check and the deciders cannot
 * drift apart. A PRN is limited to the lower of its pool and the combined
 * balance of both pools. Absent December fields coalesce to 0, so a general balance
 * behaves byte-for-byte as it did before December waste existed.
 *
 * @import { LedgerBalanceSnapshot, Pool } from '../repository/ledger-schema.js'
 */

/**
 * The available balance a creation draws on: the December pool when the PRN
 * draws it, else the derived non-December (`availableAmount -
 * decemberAvailableAmount`), which reserves December tonnage from a general
 * raise.
 *
 * @param {LedgerBalanceSnapshot} balance
 * @param {Pool} [pool]
 * @returns {number}
 */
export const availableForPool = (balance, pool) =>
  pool === POOL.DECEMBER
    ? (balance.decemberAvailableAmount ?? 0)
    : toNumber(
        subtract(balance.availableAmount, balance.decemberAvailableAmount ?? 0)
      )

/**
 * The total balance an issue draws on: the December pool when the PRN draws it,
 * else the derived non-December (`amount - decemberAmount`).
 *
 * @param {LedgerBalanceSnapshot} balance
 * @param {Pool} [pool]
 * @returns {number}
 */
export const amountForPool = (balance, pool) =>
  pool === POOL.DECEMBER
    ? (balance.decemberAmount ?? 0)
    : toNumber(subtract(balance.amount, balance.decemberAmount ?? 0))

/**
 * The December part-tonne: the part of the December available balance below a
 * whole tonne, which no PRN can draw on its own because PRNs are raised in
 * whole tonnes. Zero when the pool is whole, empty, negative or absent.
 *
 * @param {LedgerBalanceSnapshot} balance
 * @returns {number}
 */
export const decemberPartTonneOf = ({ decemberAvailableAmount = 0 }) => {
  const december = toDecimal(decemberAvailableAmount)
  return december.gt(0) ? toNumber(december.minus(december.floor())) : 0
}

export const EXCEEDED_BALANCE = Object.freeze(
  /** @type {const} */ ({ POOL: 'pool', COMBINED: 'combined' })
)

/** @typedef {(typeof EXCEEDED_BALANCE)[keyof typeof EXCEEDED_BALANCE]} ExceededBalance */

/**
 * A PRN's tonnage beside the two balances it is limited by: its pool and the
 * combined balance of both pools, both available for a raise or both total for
 * an issue.
 *
 * @typedef {{ tonnage: number, poolBalance: number, combinedBalance: number }} BalanceCheck
 */

/**
 * The balance the tonnage exceeds, or `undefined` when both cover it. When both
 * are exceeded the lower one is named; when they are equal, the pool.
 *
 * @param {BalanceCheck} check
 * @returns {ExceededBalance | undefined}
 */
export const balanceExceededBy = ({
  tonnage,
  poolBalance,
  combinedBalance
}) => {
  if (tonnage <= Math.min(poolBalance, combinedBalance)) {
    return undefined
  }
  return combinedBalance < poolBalance
    ? EXCEEDED_BALANCE.COMBINED
    : EXCEEDED_BALANCE.POOL
}
