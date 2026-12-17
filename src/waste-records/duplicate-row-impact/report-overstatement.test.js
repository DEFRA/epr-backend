import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { WASTE_RECORD_TYPE } from '../domain/model.js'
import {
  REPORT_OVERSTATEMENT,
  measureReportOverstatement,
  measuredReportOf,
  tonnageBySection
} from './report-overstatement.js'

/** @import { DuplicatedRow, StoredRowState } from './duplicated-row.js' */
/** @import { MeasuredReport } from './report-overstatement.js' */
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

const REPORT_CREATED_AT = '2026-08-03T10:15:30.500Z'

/**
 * A January 2026 monthly report of an accredited reprocessor, created after
 * the states the tests write by default.
 *
 * @type {MeasuredReport}
 */
const report = {
  id: 'report-1',
  year: toYear(2026),
  cadence: CADENCE.monthly,
  period: 1,
  wasteProcessingType: WASTE_PROCESSING_TYPE.REPROCESSOR,
  createdAt: new Date(REPORT_CREATED_AT)
}

/**
 * @param {Record<string, unknown>} data
 * @param {RowClassification} classification
 * @param {string} [writtenAt]
 * @returns {StoredRowState}
 */
const state = (data, classification, writtenAt = '2026-07-01T00:00:00Z') => ({
  id: 'state',
  writtenAt: new Date(writtenAt),
  processingType: 'REPROCESSOR_INPUT',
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

const sentOn = (/** @type {number} */ tonnage) => ({
  DATE_LOAD_LEFT_SITE: '2026-01-20',
  TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON: tonnage,
  FINAL_DESTINATION_FACILITY_TYPE: 'Reprocessor'
})

describe('measureReportOverstatement', () => {
  it('finds a report overstated by the extra state of a row its period counts, whichever state the recount keeps', () => {
    const result = measureReportOverstatement(report, [
      row([state(received(10.5), LIVE), state(received(10.5), BACKFILLED)]),
      row(
        [
          state(received(3), BACKFILLED),
          state(received(3), { ...BACKFILLED, reasons: [] })
        ],
        { rowId: 'row-2' }
      ),
      row([state(sentOn(4), LIVE), state(sentOn(4), BACKFILLED)], {
        rowId: 'row-3',
        wasteRecordType: WASTE_RECORD_TYPE.SENT_ON
      })
    ])

    expect(result).toEqual({
      outcome: REPORT_OVERSTATEMENT.OVERSTATED,
      overstatedTonnage: {
        totalTonnageReceived: 13.5,
        tonnageSentToReprocessor: 4,
        tonnageSentToExporter: 0,
        tonnageSentToAnotherSite: 0
      }
    })
  })

  it('keeps the live state where the states differ in data', () => {
    const result = measureReportOverstatement(report, [
      row([state(received(7), LIVE), state(received(9), BACKFILLED)])
    ])

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.OVERSTATED)
    expect(result.overstatedTonnage.totalTonnageReceived).toBe(9)
  })

  it('finds a report not overstated where the extra state was written after the report was created', () => {
    const result = measureReportOverstatement(report, [
      row([
        state(received(10.5), LIVE),
        state(received(10.5), BACKFILLED, '2026-08-03T10:15:31Z')
      ])
    ])

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.NOT_OVERSTATED)
  })

  it('counts nothing of a row whose states were all written after the report was created', () => {
    const result = measureReportOverstatement(report, [
      row([
        state(received(7), LIVE, '2026-09-01T00:00:00Z'),
        state(received(9), BACKFILLED, '2026-09-02T00:00:00Z')
      ])
    ])

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.NOT_OVERSTATED)
  })

  it('leaves a report undetermined where a state was written in the second the report was created', () => {
    const result = measureReportOverstatement(report, [
      row([
        state(received(10.5), LIVE),
        state(received(10.5), BACKFILLED, '2026-08-03T10:15:30Z')
      ])
    ])

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.UNDETERMINED)
  })

  it('counts a state written in the second before the report was created', () => {
    const result = measureReportOverstatement(report, [
      row([
        state(received(10.5), LIVE),
        state(received(10.5), BACKFILLED, '2026-08-03T10:15:29Z')
      ])
    ])

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.OVERSTATED)
  })

  it('leaves a report undetermined where it counted a row whose states differ in data but not the live state', () => {
    const result = measureReportOverstatement(report, [
      row([
        state(received(7), LIVE, '2026-09-01T00:00:00Z'),
        state(received(9), BACKFILLED)
      ])
    ])

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.UNDETERMINED)
  })

  it('finds a report not overstated when no duplicated row falls in its period', () => {
    const result = measureReportOverstatement(report, [
      row([
        state(received(7, '2026-03-01'), LIVE),
        state(received(9, '2026-03-02'), BACKFILLED)
      ])
    ])

    expect(result).toEqual({
      outcome: REPORT_OVERSTATEMENT.NOT_OVERSTATED,
      overstatedTonnage: {
        totalTonnageReceived: 0,
        tonnageSentToReprocessor: 0,
        tonnageSentToExporter: 0,
        tonnageSentToAnotherSite: 0
      }
    })
  })

  it('leaves a report undetermined where a row its period counts differs in data and shows no live state', () => {
    const result = measureReportOverstatement(report, [
      row([state(received(10), LIVE), state(received(10), BACKFILLED)]),
      row([state(received(7), BACKFILLED), state(received(9), BACKFILLED)], {
        rowId: 'row-2'
      })
    ])

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.UNDETERMINED)
  })

  it('ignores an undetermined row that falls outside the period', () => {
    const result = measureReportOverstatement(report, [
      row([
        state(received(7, '2026-05-01'), BACKFILLED),
        state(received(9, '2026-05-01'), BACKFILLED)
      ])
    ])

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.NOT_OVERSTATED)
  })

  it('recounts the export figures of an accredited exporter', () => {
    const exported = {
      DATE_RECEIVED_FOR_EXPORT: '2026-01-02',
      TONNAGE_RECEIVED_FOR_EXPORT: 5,
      DATE_OF_EXPORT: '2026-01-10',
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 5,
      OSR_ID: 12
    }

    const result = measureReportOverstatement(
      { ...report, wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER },
      [
        row([state(exported, LIVE), state(exported, BACKFILLED)], {
          wasteRecordType: WASTE_RECORD_TYPE.EXPORTED
        })
      ]
    )

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.OVERSTATED)
    expect(result.overstatedTonnage).toMatchObject({
      totalTonnageExported: 5,
      tonnageRefusedAtDestination: 0,
      tonnageRepatriated: 0
    })
  })

  it('recounts a registered-only exporter, whose report holds no received-not-exported figure', () => {
    const exported = {
      DATE_OF_EXPORT: '2026-02-10',
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 3,
      WAS_THE_WASTE_REFUSED: 'Yes'
    }

    const result = measureReportOverstatement(
      {
        ...report,
        cadence: CADENCE.quarterly,
        wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER
      },
      [
        row([state(exported, LIVE), state(exported, BACKFILLED)], {
          wasteRecordType: WASTE_RECORD_TYPE.EXPORTED
        })
      ]
    )

    expect(result.overstatedTonnage).toMatchObject({
      totalTonnageExported: 3,
      tonnageReceivedNotExported: 0,
      tonnageRefusedAtDestination: 3
    })
  })

  it('recounts a registered-only reprocessor by its quarterly cadence', () => {
    const quarterly = {
      MONTH_RECEIVED_FOR_REPROCESSING: '2026-02-01',
      TONNAGE_RECEIVED_FOR_RECYCLING: 6
    }

    const result = measureReportOverstatement(
      { ...report, cadence: CADENCE.quarterly },
      [row([state(quarterly, LIVE), state(quarterly, BACKFILLED)])]
    )

    expect(result.overstatedTonnage.totalTonnageReceived).toBe(6)
  })
})

describe('measuredReportOf', () => {
  const stored = {
    id: 'report-1',
    year: toYear(2026),
    cadence: 'monthly',
    period: 1,
    wasteProcessingType: 'reprocessor',
    status: { created: { at: REPORT_CREATED_AT } }
  }

  it('reads what a stored report says of how it was made', () => {
    expect(measuredReportOf(stored)).toEqual(report)
  })

  it('gives null for a report that does not say its processing type', () => {
    expect(
      measuredReportOf({ ...stored, wasteProcessingType: undefined })
    ).toBeNull()
  })

  it('gives null for a report of a cadence it does not know', () => {
    expect(measuredReportOf({ ...stored, cadence: 'weekly' })).toBeNull()
  })
})

describe('tonnageBySection', () => {
  it('gives one total for each section, with refused and stopped together and everything sent on as one', () => {
    expect(
      tonnageBySection({
        totalTonnageReceived: 1.5,
        totalTonnageExported: 2.25,
        tonnageReceivedNotExported: 0.5,
        tonnageRefusedAtDestination: 0.75,
        tonnageStoppedDuringExport: 0.25,
        totalTonnageRefusedOrStopped: 1,
        tonnageRepatriated: 0.125,
        tonnageSentToReprocessor: 0.1,
        tonnageSentToExporter: 0.2,
        tonnageSentToAnotherSite: 0.3
      })
    ).toEqual({
      received: 1.5,
      exported: 2.25,
      receivedNotExported: 0.5,
      refusedOrStopped: 1,
      repatriated: 0.125,
      sentOn: 0.6
    })
  })

  it('gives zero for a section no report holds', () => {
    expect(tonnageBySection({})).toEqual({
      received: 0,
      exported: 0,
      receivedNotExported: 0,
      refusedOrStopped: 0,
      repatriated: 0,
      sentOn: 0
    })
  })
})
