import { add, subtract, toNumber } from '#common/helpers/decimal-utils.js'
import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { aggregateReportDetail } from '#reports/domain/aggregation/aggregate-report-detail.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { OPERATOR_CATEGORY } from '#reports/domain/operator-category.js'

import { differingFields, findLiveState } from './duplicated-row.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { AggregatedReportDetail } from '#reports/domain/aggregation/aggregate-report-detail.js'
 * @import { Cadence } from '#reports/domain/cadence.js'
 * @import { OperatorCategory } from '#reports/domain/operator-category.js'
 * @import { DuplicatedRow, StoredRowState } from './duplicated-row.js'
 */

export const REPORT_OVERSTATEMENT = Object.freeze({
  OVERSTATED: 'overstated',
  NOT_OVERSTATED: 'not-overstated',
  UNDETERMINED: 'undetermined'
})

/**
 * @typedef {typeof REPORT_OVERSTATEMENT[keyof typeof REPORT_OVERSTATEMENT]} ReportOverstatementOutcome
 */

/**
 * What a stored report says of how it was made.
 *
 * @typedef {{
 *   id: string,
 *   year: Year,
 *   cadence: Cadence,
 *   period: number,
 *   wasteProcessingType: string
 * }} MeasuredReport
 */

/**
 * The tonnage figures a report computes from its rows, by name.
 *
 * @typedef {Record<string, number>} TonnageFigures
 */

/**
 * Tonnage by the section of a report it sits in, with refused and stopped
 * together and everything sent on as one.
 *
 * @typedef {{
 *   received: number,
 *   exported: number,
 *   receivedNotExported: number,
 *   refusedOrStopped: number,
 *   repatriated: number,
 *   sentOn: number
 * }} SectionTonnage
 */

/**
 * @param {TonnageFigures} figures
 * @returns {SectionTonnage}
 */
export const tonnageBySection = (figures) => ({
  received: figures.totalTonnageReceived ?? 0,
  exported: figures.totalTonnageExported ?? 0,
  receivedNotExported: figures.tonnageReceivedNotExported ?? 0,
  refusedOrStopped: figures.totalTonnageRefusedOrStopped ?? 0,
  repatriated: figures.tonnageRepatriated ?? 0,
  sentOn: toNumber(
    add(
      add(
        figures.tonnageSentToReprocessor ?? 0,
        figures.tonnageSentToExporter ?? 0
      ),
      figures.tonnageSentToAnotherSite ?? 0
    )
  )
})

/**
 * @typedef {{
 *   outcome: ReportOverstatementOutcome,
 *   overstatedTonnage: TonnageFigures
 * }} ReportOverstatement
 */

/**
 * A monthly report is an accredited operator's and a quarterly one a
 * registered-only operator's.
 *
 * @type {Record<string, Record<Cadence, OperatorCategory>>}
 */
const OPERATOR_CATEGORY_BY_REPORT = {
  [WASTE_PROCESSING_TYPE.REPROCESSOR]: {
    [CADENCE.monthly]: OPERATOR_CATEGORY.REPROCESSOR,
    [CADENCE.quarterly]: OPERATOR_CATEGORY.REPROCESSOR_REGISTERED_ONLY
  },
  [WASTE_PROCESSING_TYPE.EXPORTER]: {
    [CADENCE.monthly]: OPERATOR_CATEGORY.EXPORTER,
    [CADENCE.quarterly]: OPERATOR_CATEGORY.EXPORTER_REGISTERED_ONLY
  }
}

/**
 * @param {AggregatedReportDetail} detail
 * @returns {TonnageFigures}
 */
const tonnageFigures = ({ recyclingActivity, exportActivity, wasteSent }) => ({
  totalTonnageReceived: recyclingActivity.totalTonnageReceived,
  ...(exportActivity && {
    totalTonnageExported: exportActivity.totalTonnageExported,
    tonnageReceivedNotExported: exportActivity.tonnageReceivedNotExported ?? 0,
    tonnageRefusedAtDestination: exportActivity.tonnageRefusedAtDestination,
    tonnageStoppedDuringExport: exportActivity.tonnageStoppedDuringExport,
    totalTonnageRefusedOrStopped: exportActivity.totalTonnageRefusedOrStopped,
    tonnageRepatriated: exportActivity.tonnageRepatriated
  }),
  tonnageSentToReprocessor: wasteSent.tonnageSentToReprocessor,
  tonnageSentToExporter: wasteSent.tonnageSentToExporter,
  tonnageSentToAnotherSite: wasteSent.tonnageSentToAnotherSite
})

/**
 * @param {MeasuredReport} report
 * @returns {(rows: { wasteRecordType: DuplicatedRow['wasteRecordType'], state: StoredRowState }[]) => TonnageFigures}
 */
const figuresFor = (report) => {
  const operatorCategory =
    OPERATOR_CATEGORY_BY_REPORT[report.wasteProcessingType][report.cadence]
  return (rows) =>
    tonnageFigures(
      aggregateReportDetail(
        rows.map(({ wasteRecordType, state }) => ({
          wasteRecordType,
          data: state.data
        })),
        {
          operatorCategory,
          cadence: report.cadence,
          year: report.year,
          period: report.period,
          source: { summaryLogId: null, lastUploadedAt: null }
        }
      )
    )
}

/** @param {TonnageFigures} figures */
const isAllZero = (figures) => Object.values(figures).every((v) => v === 0)

/**
 * The state the recount keeps: any one where the states agree on their data,
 * since a report reads nothing else, and otherwise the live state.
 *
 * @param {DuplicatedRow} row
 * @returns {StoredRowState | undefined}
 */
const keptState = (row) =>
  differingFields(row.states).some((field) => field.startsWith('data.'))
    ? findLiveState(row.states)
    : row.states[0]

/**
 * How far a summary log's duplicated rows overstate a report created from it.
 * Report figures are sums over rows, so the overstatement is the figures of
 * every state of the duplicated rows less those of the states the recount
 * keeps.
 *
 * @param {MeasuredReport} report
 * @param {DuplicatedRow[]} rows
 * @returns {ReportOverstatement}
 */
export const measureReportOverstatement = (report, rows) => {
  const figures = figuresFor(report)

  const resolved = rows.flatMap((row) => {
    const kept = keptState(row)
    return kept ? [{ row, kept }] : []
  })
  const unresolvedInPeriod = rows
    .filter((row) => !keptState(row))
    .some((row) =>
      row.states.some(
        (state) =>
          !isAllZero(figures([{ wasteRecordType: row.wasteRecordType, state }]))
      )
    )

  const stated = figures(
    resolved.flatMap(({ row }) =>
      row.states.map((state) => ({
        wasteRecordType: row.wasteRecordType,
        state
      }))
    )
  )
  const recounted = figures(
    resolved.map(({ row, kept }) => ({
      wasteRecordType: row.wasteRecordType,
      state: kept
    }))
  )
  const overstatedTonnage = Object.fromEntries(
    Object.entries(stated).map(([name, value]) => [
      name,
      toNumber(subtract(value, recounted[name]))
    ])
  )

  if (unresolvedInPeriod) {
    return { outcome: REPORT_OVERSTATEMENT.UNDETERMINED, overstatedTonnage }
  }
  return {
    outcome: isAllZero(overstatedTonnage)
      ? REPORT_OVERSTATEMENT.NOT_OVERSTATED
      : REPORT_OVERSTATEMENT.OVERSTATED,
    overstatedTonnage
  }
}
