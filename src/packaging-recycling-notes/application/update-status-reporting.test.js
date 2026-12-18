import { describe, it, expect, vi } from 'vitest'

import {
  logWasteBalanceUpdate,
  LOG_OPERATION_BY_EVENT_KIND,
  toTransitionError
} from './update-status-reporting.js'
import {
  LEDGER_MISSING_AFTER_ISSUE,
  PrnBalanceRejectionError,
  PrnLedgerRejectionError,
  PRN_TRANSITION_EFFECTS
} from '#packaging-recycling-notes/domain/prn-transition.js'
import {
  PRN_STATUS,
  StatusConflictError
} from '#packaging-recycling-notes/domain/model.js'
import { PRN_COMMAND_REJECTION } from '#waste-balances/domain/commands.js'
import { POOL } from '#waste-balances/repository/ledger-schema.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import { LEDGER_EVENT_KIND } from '#waste-balances/repository/ledger-schema.js'

const ACCREDITATION_NUMBER = toAccreditationNumber('A26ER5000000001PA')
const PRN_ID = 'prn-1'

/**
 * @param {import('#packaging-recycling-notes/domain/prn-transition.js').PrnLedgerRejection} reason
 */
const refusal = (reason) =>
  new PrnLedgerRejectionError(
    reason,
    PRN_STATUS.AWAITING_ACCEPTANCE,
    PRN_STATUS.ACCEPTED
  )

const BALANCE_CHECK = {
  tonnage: 10,
  pool: POOL.DECEMBER,
  poolBalance: 10,
  combinedBalance: -1
}

/**
 * @param {import('#waste-balances/domain/commands.js').PrnBalanceRejection} reason
 */
const balanceRefusal = (reason) =>
  new PrnBalanceRejectionError(
    reason,
    BALANCE_CHECK,
    PRN_STATUS.DRAFT,
    PRN_STATUS.AWAITING_AUTHORISATION
  )

describe('LOG_OPERATION_BY_EVENT_KIND', () => {
  it('labels every event kind a transition can append', () => {
    const unlabelled = PRN_TRANSITION_EFFECTS.filter(
      ({ kind }) => !LOG_OPERATION_BY_EVENT_KIND[kind]
    )

    expect(unlabelled).toEqual([])
  })
})

describe('logWasteBalanceUpdate', () => {
  it('records the operation, the PRN and the tonnage against the transition', () => {
    const logger = /** @type {import('#common/hapi-types.js').TypedLogger} */ (
      /** @type {unknown} */ ({ info: vi.fn() })
    )

    logWasteBalanceUpdate(logger, {
      events: [{ kind: LEDGER_EVENT_KIND.PRN_ISSUED }],
      prn: { id: PRN_ID, tonnage: 10 },
      fromStatus: PRN_STATUS.DRAFT,
      newStatus: PRN_STATUS.AWAITING_AUTHORISATION
    })

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `Waste balance ${LOG_OPERATION_BY_EVENT_KIND[LEDGER_EVENT_KIND.PRN_ISSUED]} for PRN ${PRN_ID} (${PRN_STATUS.DRAFT} -> ${PRN_STATUS.AWAITING_AUTHORISATION}), tonnage 10`,
        event: expect.objectContaining({
          action: 'waste_balance_updated',
          category: 'database',
          reference: PRN_ID
        })
      })
    )
  })

  it('logs one line per appended event', () => {
    const logger = /** @type {import('#common/hapi-types.js').TypedLogger} */ (
      /** @type {unknown} */ ({ info: vi.fn() })
    )

    logWasteBalanceUpdate(logger, {
      events: [
        { kind: LEDGER_EVENT_KIND.PRN_ISSUED },
        { kind: LEDGER_EVENT_KIND.PRN_ACCEPTED }
      ],
      prn: { id: PRN_ID, tonnage: 10 },
      fromStatus: PRN_STATUS.DRAFT,
      newStatus: PRN_STATUS.AWAITING_AUTHORISATION
    })

    expect(logger.info).toHaveBeenCalledTimes(2)
  })
})

describe('toTransitionError', () => {
  it('names the accreditation on a 400 when the ledger has no events', () => {
    expect(
      toTransitionError(
        refusal(PRN_COMMAND_REJECTION.NO_LEDGER),
        ACCREDITATION_NUMBER
      )
    ).toMatchObject({
      isBoom: true,
      output: { statusCode: 400 },
      message: `No waste balance found for accreditation: ${ACCREDITATION_NUMBER}`
    })
  })

  it.each([
    [
      PRN_COMMAND_REJECTION.INSUFFICIENT_AVAILABLE_BALANCE,
      'Insufficient available waste balance',
      'pool'
    ],
    [
      PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_AVAILABLE_BALANCE,
      'Insufficient combined available waste balance',
      'combined'
    ]
  ])(
    'raises a 409 carrying the code and exceeded balance for %s, logged with the figures',
    (reason, message, exceededBalance) => {
      expect(
        toTransitionError(balanceRefusal(reason), ACCREDITATION_NUMBER)
      ).toMatchObject({
        isBoom: true,
        code: 'INSUFFICIENT_AVAILABLE_BALANCE',
        event: {
          reason: `accreditationNumber=${ACCREDITATION_NUMBER} tonnage=10 pool=december poolBalance=10 combinedBalance=-1 exceededBalance=${exceededBalance} rejected=INSUFFICIENT_AVAILABLE_BALANCE`
        },
        output: {
          statusCode: 409,
          payload: {
            message,
            code: 'INSUFFICIENT_AVAILABLE_BALANCE',
            exceededBalance
          }
        }
      })
    }
  )

  it.each([
    [
      PRN_COMMAND_REJECTION.INSUFFICIENT_TOTAL_BALANCE,
      'Insufficient total waste balance',
      'pool'
    ],
    [
      PRN_COMMAND_REJECTION.INSUFFICIENT_COMBINED_TOTAL_BALANCE,
      'Insufficient combined total waste balance',
      'combined'
    ]
  ])(
    'raises a 409 with the message only for %s, logged with the figures',
    (reason, message, exceededBalance) => {
      const error = toTransitionError(
        balanceRefusal(reason),
        ACCREDITATION_NUMBER
      )

      expect(error).toMatchObject({
        isBoom: true,
        code: 'INSUFFICIENT_TOTAL_BALANCE',
        event: {
          reason: `accreditationNumber=${ACCREDITATION_NUMBER} tonnage=10 pool=december poolBalance=10 combinedBalance=-1 exceededBalance=${exceededBalance} rejected=INSUFFICIENT_TOTAL_BALANCE`
        },
        output: { statusCode: 409, payload: { message } }
      })
      expect(error).not.toHaveProperty('output.payload.code')
    }
  )

  it('raises a 500 naming the transition when an issued PRN has no ledger', () => {
    expect(
      toTransitionError(
        refusal(LEDGER_MISSING_AFTER_ISSUE),
        ACCREDITATION_NUMBER
      )
    ).toMatchObject({
      isBoom: true,
      output: { statusCode: 500 },
      message: expect.stringContaining(
        `${PRN_STATUS.AWAITING_ACCEPTANCE} -> ${PRN_STATUS.ACCEPTED}`
      )
    })
  })

  it('passes a transition-rule error through untouched, so the routes still map it', () => {
    const error = new StatusConflictError(PRN_STATUS.DRAFT, PRN_STATUS.ACCEPTED)

    expect(toTransitionError(error, ACCREDITATION_NUMBER)).toBe(error)
  })
})
