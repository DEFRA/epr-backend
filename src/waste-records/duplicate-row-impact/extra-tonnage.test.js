import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { WASTE_RECORD_TYPE } from '../domain/model.js'
import { extraTonnageOf } from './extra-tonnage.js'

/** @import { DuplicatedRow, StoredRowState } from './duplicated-row.js' */
/** @import { RowClassification } from '../repository/schema.js' */

/** @type {RowClassification} */
const LIVE = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [],
  transactionAmount: 0
}

/** @type {RowClassification} */
const BACKFILLED = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [{ code: 'MISSING_REQUIRED_FIELD', field: 'SUPPLIER_NAME' }],
  transactionAmount: 0
}

/**
 * @param {Record<string, unknown>} data
 * @param {RowClassification} classification
 * @param {string} [processingType]
 * @returns {StoredRowState}
 */
const state = (data, classification, processingType = 'REPROCESSOR_INPUT') => ({
  id: 'state',
  writtenAt: new Date('2026-07-08T01:00:00Z'),
  processingType,
  data,
  classification
})

/**
 * @param {StoredRowState[]} states
 * @param {Partial<DuplicatedRow>} [overrides]
 * @returns {DuplicatedRow}
 */
const row = (states, overrides = {}) => ({
  fileId: toSummaryLogFileId('file-1'),
  ledgerId: {
    organisationNumber: toOrganisationNumber('500001'),
    registrationNumber: toRegistrationNumber('R26SR500001'),
    accreditationNumber: null,
    year: toYear(2026)
  },
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  rowId: 'row-1',
  states,
  ...overrides
})

const received = (/** @type {number} */ tonnage, date = '2026-01-15') => ({
  DATE_RECEIVED_FOR_REPROCESSING: date,
  TONNAGE_RECEIVED_FOR_RECYCLING: tonnage
})

describe('extraTonnageOf', () => {
  it('sums the tonnage of the extra states across every month of the year', () => {
    expect(
      extraTonnageOf([
        row([
          state(received(1.5), LIVE),
          state(received(1.5), BACKFILLED),
          state(received(1.5), BACKFILLED)
        ]),
        row(
          [
            state(received(2.25, '2026-11-30'), LIVE),
            state(received(2.25, '2026-11-30'), BACKFILLED)
          ],
          { rowId: 'row-2' }
        )
      ])
    ).toMatchObject({ totalTonnageReceived: 5.25 })
  })

  it('counts the states the live state is not, where the states differ in data', () => {
    expect(
      extraTonnageOf([
        row([state(received(4), BACKFILLED), state(received(6), LIVE)])
      ])
    ).toMatchObject({ totalTonnageReceived: 4 })
  })

  it('counts nothing of a row whose states differ in data and show no live state', () => {
    expect(
      extraTonnageOf([
        row([state(received(4), BACKFILLED), state(received(6), BACKFILLED)])
      ])
    ).toEqual({})
  })

  it('counts nothing a row carries outside its ledger year', () => {
    expect(
      extraTonnageOf([
        row([
          state(received(4, '2025-12-31'), LIVE),
          state(received(4, '2025-12-31'), BACKFILLED)
        ])
      ])
    ).toMatchObject({ totalTonnageReceived: 0 })
  })

  it('counts a registered-only row by its quarterly report', () => {
    const quarterly = {
      MONTH_RECEIVED_FOR_REPROCESSING: '2026-08-01',
      TONNAGE_RECEIVED_FOR_RECYCLING: 3
    }

    expect(
      extraTonnageOf([
        row([
          state(quarterly, LIVE, 'REPROCESSOR_REGISTERED_ONLY'),
          state(quarterly, BACKFILLED, 'REPROCESSOR_REGISTERED_ONLY')
        ])
      ])
    ).toMatchObject({ totalTonnageReceived: 3 })
  })

  it.for([
    ['EXPORTER', 'monthly'],
    ['EXPORTER_REGISTERED_ONLY', 'quarterly']
  ])(
    'counts an exported row of a %s template by its %s report',
    ([processingType]) => {
      const exported = {
        DATE_OF_EXPORT: '2026-03-10',
        TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 2.5
      }
      const tonnage = extraTonnageOf([
        row(
          [
            state(exported, LIVE, processingType),
            state(exported, BACKFILLED, processingType)
          ],
          { wasteRecordType: WASTE_RECORD_TYPE.EXPORTED }
        )
      ])

      expect(tonnage).toMatchObject({ totalTonnageExported: 2.5 })
    }
  )

  it('counts nothing of a state whose template it does not know', () => {
    expect(
      extraTonnageOf([
        row([
          state(received(4), LIVE, 'UNKNOWN'),
          state(received(4), BACKFILLED, 'UNKNOWN')
        ])
      ])
    ).toEqual({})
  })
})
