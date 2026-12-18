import { describe, it, expect } from 'vitest'

import { LOGGING_EVENT_ACTIONS } from '#common/enums/event.js'
import { EXCEEDED_BALANCE } from '#waste-balances/domain/pool-balances.js'
import {
  INSUFFICIENT_AVAILABLE_BALANCE_CODE,
  insufficientAvailableBalanceConflict
} from './insufficient-balance-conflict.js'

const event = {
  action: LOGGING_EVENT_ACTIONS.REQUEST_FAILURE,
  reason: 'tonnage=10'
}

describe('insufficientAvailableBalanceConflict', () => {
  it('builds a 409 naming the pool when the pool was exceeded', () => {
    expect(
      insufficientAvailableBalanceConflict(EXCEEDED_BALANCE.POOL, event)
    ).toMatchObject({
      code: INSUFFICIENT_AVAILABLE_BALANCE_CODE,
      event,
      output: {
        statusCode: 409,
        payload: {
          message: 'Insufficient available waste balance',
          code: 'INSUFFICIENT_AVAILABLE_BALANCE',
          exceededBalance: 'pool'
        }
      }
    })
  })

  it('builds a 409 naming the combined balance when it was exceeded', () => {
    expect(
      insufficientAvailableBalanceConflict(EXCEEDED_BALANCE.COMBINED, event)
    ).toMatchObject({
      output: {
        statusCode: 409,
        payload: {
          message: 'Insufficient combined available waste balance',
          code: 'INSUFFICIENT_AVAILABLE_BALANCE',
          exceededBalance: 'combined'
        }
      }
    })
  })
})
