import { conflict } from '#common/helpers/logging/cdp-boom.js'
import { EXCEEDED_BALANCE } from '#waste-balances/domain/pool-balances.js'

/**
 * @import { CdpBoomEvent } from '#common/helpers/logging/cdp-boom.js'
 * @import { ExceededBalance } from '#waste-balances/domain/pool-balances.js'
 */

/**
 * Contract with the frontend, which reads `code` and `exceededBalance` from a
 * refused raise to render the matching tonnage error.
 */
export const INSUFFICIENT_AVAILABLE_BALANCE_CODE =
  'INSUFFICIENT_AVAILABLE_BALANCE'

const MESSAGE = Object.freeze({
  [EXCEEDED_BALANCE.POOL]: 'Insufficient available waste balance',
  [EXCEEDED_BALANCE.COMBINED]: 'Insufficient combined available waste balance'
})

/**
 * The 409 a raise refused for insufficient available balance answers with,
 * from the create pre-check and from the confirm step alike.
 *
 * @param {ExceededBalance} exceededBalance
 * @param {CdpBoomEvent} event
 */
export const insufficientAvailableBalanceConflict = (exceededBalance, event) =>
  conflict(MESSAGE[exceededBalance], INSUFFICIENT_AVAILABLE_BALANCE_CODE, {
    event,
    payload: { code: INSUFFICIENT_AVAILABLE_BALANCE_CODE, exceededBalance }
  })
