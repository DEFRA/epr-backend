import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { differingFields, findLiveState } from './duplicated-row.js'

/** @import { StoredRowState } from './duplicated-row.js' */

/**
 * @param {Partial<StoredRowState>} [overrides]
 * @returns {StoredRowState}
 */
const state = (overrides = {}) => ({
  id: 'state',
  writtenAt: new Date('2026-07-01T00:00:00Z'),
  processingType: 'REPROCESSOR_INPUT',
  data: { TONNAGE: 10 },
  classification: {
    outcome: WASTE_BALANCE_OUTCOME.INCLUDED,
    reasons: [],
    transactionAmount: 10
  },
  ...overrides
})

const excludedWithoutReasons = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [],
  transactionAmount: 0
}

const excludedWithReasons = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [{ code: 'MISSING_REQUIRED_FIELD', field: 'TONNAGE' }],
  transactionAmount: 0
}

describe('findLiveState', () => {
  it('picks the one state excluded with no reasons, as the live path stamped a row it excluded before 20 July', () => {
    const live = state({ id: 'live', classification: excludedWithoutReasons })
    const extra = state({ id: 'extra', classification: excludedWithReasons })

    expect(findLiveState([extra, live])).toBe(live)
  })

  it('picks none when no state is excluded with no reasons', () => {
    expect(
      findLiveState([
        state({ classification: excludedWithReasons }),
        state({ data: { TONNAGE: 20 } })
      ])
    ).toBeUndefined()
  })

  it('picks none when more than one state is excluded with no reasons', () => {
    expect(
      findLiveState([
        state({ classification: excludedWithoutReasons }),
        state({ classification: excludedWithoutReasons, data: { TONNAGE: 2 } })
      ])
    ).toBeUndefined()
  })
})

describe('differingFields', () => {
  it('names each data field and part of the classification in which the states differ', () => {
    expect(
      differingFields([
        state({ data: { TONNAGE: 10, DATE: '2026-01-01', SAME: 'a' } }),
        state({
          data: { TONNAGE: 12, SAME: 'a' },
          classification: excludedWithReasons
        })
      ])
    ).toEqual([
      'classification.outcome',
      'classification.reasons',
      'classification.transactionAmount',
      'data.DATE',
      'data.TONNAGE'
    ])
  })

  it('names the processing type and the link when they differ', () => {
    const link = {
      year: toYear(2025),
      rowId: 'r',
      rowStateId: 's',
      suppliedFields: []
    }

    expect(
      differingFields([state({ link }), state({ processingType: 'EXPORTER' })])
    ).toEqual(['link', 'processingType'])
  })

  it('names nothing when the states agree', () => {
    expect(differingFields([state(), state({ id: 'other' })])).toEqual([])
  })
})
