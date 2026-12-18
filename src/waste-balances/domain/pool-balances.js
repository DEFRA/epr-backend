import { subtract, toNumber } from '#common/helpers/decimal-utils.js'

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

export const EXCEEDED_BALANCE = Object.freeze(
  /** @type {const} */ ({ POOL: 'pool', COMBINED: 'combined' })
)

/** @typedef {(typeof EXCEEDED_BALANCE)[keyof typeof EXCEEDED_BALANCE]} ExceededBalance */

/**
 * @param {LedgerBalanceSnapshot} balance
 * @param {Pool | undefined} pool
 * @param {number} tonnage
 * @returns {boolean}
 */
export const isEnoughWasteBalanceAvailable = (balance, pool, tonnage) =>
  tonnage <= Math.min(availableForPool(balance, pool), balance.availableAmount)

/**
 * The balance a refused raise exceeded: the combined available balance when
 * it is lower than the pool's, else the pool.
 *
 * @param {LedgerBalanceSnapshot} balance
 * @param {Pool | undefined} pool
 * @returns {ExceededBalance}
 */
export const exceededAvailableWasteBalance = (balance, pool) =>
  balance.availableAmount < availableForPool(balance, pool)
    ? EXCEEDED_BALANCE.COMBINED
    : EXCEEDED_BALANCE.POOL

/**
 * @param {LedgerBalanceSnapshot} balance
 * @param {Pool | undefined} pool
 * @param {number} tonnage
 * @returns {boolean}
 */
export const isEnoughTotalWasteBalance = (balance, pool, tonnage) =>
  tonnage <= Math.min(amountForPool(balance, pool), balance.amount)

/**
 * The balance a refused issue exceeded: the combined total balance when it is
 * lower than the pool's, else the pool.
 *
 * @param {LedgerBalanceSnapshot} balance
 * @param {Pool | undefined} pool
 * @returns {ExceededBalance}
 */
export const exceededTotalWasteBalance = (balance, pool) =>
  balance.amount < amountForPool(balance, pool)
    ? EXCEEDED_BALANCE.COMBINED
    : EXCEEDED_BALANCE.POOL
