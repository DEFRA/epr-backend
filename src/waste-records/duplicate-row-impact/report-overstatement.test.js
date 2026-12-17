import { describe, expect, it } from 'vitest'

import { toYear } from '#common/helpers/dates/year.js'
import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { aggregateReportDetail } from '#reports/domain/aggregation/aggregate-report-detail.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { OPERATOR_CATEGORY } from '#reports/domain/operator-category.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { WASTE_RECORD_TYPE } from '../domain/model.js'
import {
  REPORT_OVERSTATEMENT,
  measureReportOverstatement,
  measuredReportOf,
  tonnageBySection
} from './report-overstatement.js'

/** @import { WasteProcessingTypeValue } from '#domain/organisations/model.js' */
/** @import { Cadence } from '#reports/domain/cadence.js' */
/** @import { OperatorCategory } from '#reports/domain/operator-category.js' */
/** @import { DuplicatedRow, StoredRowState } from './duplicated-row.js' */
/** @import { LogState, MeasuredReport } from './report-overstatement.js' */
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

const YEAR = toYear(2026)

/**
 * @param {Record<string, unknown>} data
 * @param {RowClassification} classification
 * @returns {StoredRowState}
 */
const state = (data, classification) => ({
  id: 'state',
  writtenAt: new Date('2026-07-08T01:00:00Z'),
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
    year: YEAR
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

/**
 * A row of the log that holds one state.
 *
 * @type {LogState}
 */
const singleState = {
  rowId: 'row-9',
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  data: received(2)
}

/**
 * Every state the log holds: its duplicated rows' states and the others.
 *
 * @param {DuplicatedRow[]} rows
 * @returns {LogState[]}
 */
const everyStateOf = (rows) => [
  singleState,
  ...rows.flatMap(({ rowId, wasteRecordType, states }) =>
    states.map(({ data }) => ({ rowId, wasteRecordType, data }))
  )
]

/**
 * The log's states with only the first state of each duplicated row, as a
 * report made from one record per row counted them.
 *
 * @param {DuplicatedRow[]} rows
 * @returns {LogState[]}
 */
const oneStatePerRowOf = (rows) => [
  singleState,
  ...rows.map(({ rowId, wasteRecordType, states: [{ data }] }) => ({
    rowId,
    wasteRecordType,
    data
  }))
]

/**
 * @typedef {{
 *   cadence?: Cadence,
 *   wasteProcessingType?: WasteProcessingTypeValue,
 *   operatorCategory?: OperatorCategory
 * }} ReportKind
 */

/**
 * The January 2026 report created from the states given, a monthly report of
 * an accredited reprocessor unless the kind says otherwise.
 *
 * @param {LogState[]} states
 * @param {ReportKind} [kind]
 * @returns {MeasuredReport}
 */
const reportCreatedFrom = (
  states,
  {
    cadence = CADENCE.monthly,
    wasteProcessingType = WASTE_PROCESSING_TYPE.REPROCESSOR,
    operatorCategory = OPERATOR_CATEGORY.REPROCESSOR
  } = {}
) => {
  const { recyclingActivity, exportActivity, wasteSent } =
    aggregateReportDetail(states, {
      operatorCategory,
      cadence,
      year: YEAR,
      period: 1,
      source: { summaryLogId: null, lastUploadedAt: null }
    })
  const report = measuredReportOf({
    year: YEAR,
    cadence,
    period: 1,
    wasteProcessingType,
    recyclingActivity,
    exportActivity,
    wasteSent
  })
  if (!report) {
    throw new Error('The report does not say what it reports')
  }
  return report
}

describe('measureReportOverstatement', () => {
  const rows = [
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
  ]

  it('finds a report overstated where its stored figures count every state, by the extra states', () => {
    const report = reportCreatedFrom(everyStateOf(rows))

    expect(
      measureReportOverstatement(report, everyStateOf(rows), rows)
    ).toEqual({
      outcome: REPORT_OVERSTATEMENT.OVERSTATED,
      overstatedTonnage: {
        totalTonnageReceived: 13.5,
        tonnageSentToReprocessor: 4,
        tonnageSentToExporter: 0,
        tonnageSentToAnotherSite: 0
      }
    })
  })

  it('finds a report not overstated where its stored figures count one state of each row', () => {
    const report = reportCreatedFrom(oneStatePerRowOf(rows))

    expect(
      measureReportOverstatement(report, everyStateOf(rows), rows)
    ).toEqual({
      outcome: REPORT_OVERSTATEMENT.NOT_OVERSTATED,
      overstatedTonnage: {}
    })
  })

  it('leaves a report undetermined where its stored figures match neither recount', () => {
    const report = reportCreatedFrom([{ ...singleState, data: received(99) }])

    expect(
      measureReportOverstatement(report, everyStateOf(rows), rows)
    ).toEqual({
      outcome: REPORT_OVERSTATEMENT.UNDETERMINED,
      overstatedTonnage: {}
    })
  })

  it('keeps the live state where the states differ in data', () => {
    const differing = [
      row([state(received(7), BACKFILLED), state(received(9), LIVE)])
    ]
    const report = reportCreatedFrom(everyStateOf(differing))

    const result = measureReportOverstatement(
      report,
      everyStateOf(differing),
      differing
    )

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.OVERSTATED)
    expect(result.overstatedTonnage.totalTonnageReceived).toBe(7)
  })

  it('leaves a report undetermined where a row its period counts differs in data and shows no live state', () => {
    const unresolved = [
      row([state(received(7), BACKFILLED), state(received(9), BACKFILLED)])
    ]
    const report = reportCreatedFrom(everyStateOf(unresolved))

    expect(
      measureReportOverstatement(report, everyStateOf(unresolved), unresolved)
        .outcome
    ).toBe(REPORT_OVERSTATEMENT.UNDETERMINED)
  })

  it('ignores a row with no live state that falls outside the period', () => {
    const unresolved = [
      row([
        state(received(7, '2026-05-01'), BACKFILLED),
        state(received(9, '2026-05-01'), BACKFILLED)
      ])
    ]
    const report = reportCreatedFrom(everyStateOf(unresolved))

    expect(
      measureReportOverstatement(report, everyStateOf(unresolved), unresolved)
        .outcome
    ).toBe(REPORT_OVERSTATEMENT.NOT_OVERSTATED)
  })

  it('recounts the export figures of an accredited exporter', () => {
    const exported = {
      DATE_RECEIVED_FOR_EXPORT: '2026-01-02',
      TONNAGE_RECEIVED_FOR_EXPORT: 5,
      DATE_OF_EXPORT: '2026-01-10',
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 5,
      OSR_ID: 12
    }
    const exportRows = [
      row([state(exported, LIVE), state(exported, BACKFILLED)], {
        wasteRecordType: WASTE_RECORD_TYPE.EXPORTED
      })
    ]
    const kind = {
      wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER,
      operatorCategory: OPERATOR_CATEGORY.EXPORTER
    }
    const report = reportCreatedFrom(everyStateOf(exportRows), kind)

    const result = measureReportOverstatement(
      report,
      everyStateOf(exportRows),
      exportRows
    )

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.OVERSTATED)
    expect(result.overstatedTonnage).toMatchObject({
      totalTonnageExported: 5,
      tonnageRefusedAtDestination: 0,
      tonnageRepatriated: 0
    })
  })

  it('leaves out the received-not-exported figure a registered-only exporter enters itself', () => {
    const exported = {
      DATE_OF_EXPORT: '2026-02-10',
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 3,
      WAS_THE_WASTE_REFUSED: 'Yes'
    }
    const exportRows = [
      row([state(exported, LIVE), state(exported, BACKFILLED)], {
        wasteRecordType: WASTE_RECORD_TYPE.EXPORTED
      })
    ]
    const created = reportCreatedFrom(everyStateOf(exportRows), {
      cadence: CADENCE.quarterly,
      wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER,
      operatorCategory: OPERATOR_CATEGORY.EXPORTER_REGISTERED_ONLY
    })
    const report = {
      ...created,
      figures: { ...created.figures, tonnageReceivedNotExported: 1.25 }
    }

    const result = measureReportOverstatement(
      report,
      everyStateOf(exportRows),
      exportRows
    )

    expect(result.outcome).toBe(REPORT_OVERSTATEMENT.OVERSTATED)
    expect(result.overstatedTonnage).not.toHaveProperty(
      'tonnageReceivedNotExported'
    )
    expect(result.overstatedTonnage).toMatchObject({
      totalTonnageExported: 3,
      tonnageRefusedAtDestination: 3
    })
  })

  it('recounts a registered-only reprocessor by its quarterly cadence', () => {
    const quarterly = {
      MONTH_RECEIVED_FOR_REPROCESSING: '2026-02-01',
      TONNAGE_RECEIVED_FOR_RECYCLING: 6
    }
    const quarterlyRows = [
      row([state(quarterly, LIVE), state(quarterly, BACKFILLED)])
    ]
    const report = reportCreatedFrom(everyStateOf(quarterlyRows), {
      cadence: CADENCE.quarterly,
      operatorCategory: OPERATOR_CATEGORY.REPROCESSOR_REGISTERED_ONLY
    })

    expect(
      measureReportOverstatement(
        report,
        everyStateOf(quarterlyRows),
        quarterlyRows
      ).overstatedTonnage.totalTonnageReceived
    ).toBe(6)
  })
})

describe('measuredReportOf', () => {
  const stored = {
    year: YEAR,
    cadence: 'monthly',
    period: 1,
    wasteProcessingType: 'reprocessor',
    recyclingActivity: {
      suppliers: [],
      totalTonnageReceived: 4.5,
      tonnageRecycled: 3,
      tonnageNotRecycled: 1.5
    },
    wasteSent: {
      tonnageSentToReprocessor: 1,
      tonnageSentToExporter: 0,
      tonnageSentToAnotherSite: 0.25,
      finalDestinations: []
    }
  }

  it('reads what a stored report says of how it was made, and the figures it stores', () => {
    expect(measuredReportOf(stored)).toEqual({
      year: YEAR,
      cadence: CADENCE.monthly,
      period: 1,
      wasteProcessingType: WASTE_PROCESSING_TYPE.REPROCESSOR,
      figures: {
        totalTonnageReceived: 4.5,
        tonnageSentToReprocessor: 1,
        tonnageSentToExporter: 0,
        tonnageSentToAnotherSite: 0.25
      }
    })
  })

  it('gives null for a report that does not say its processing type', () => {
    expect(
      measuredReportOf({ ...stored, wasteProcessingType: undefined })
    ).toBeNull()
  })

  it('gives null for a report of a cadence it does not know', () => {
    expect(measuredReportOf({ ...stored, cadence: 'weekly' })).toBeNull()
  })

  it('gives null for a report that stores no figures', () => {
    expect(
      measuredReportOf({ ...stored, recyclingActivity: undefined })
    ).toBeNull()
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
