import { add, subtract, toNumber } from '#common/helpers/decimal-utils.js'
import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { aggregateReportDetail } from '#reports/domain/aggregation/aggregate-report-detail.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { OPERATOR_CATEGORY } from '#reports/domain/operator-category.js'

import { differingFields, findLiveState } from './duplicated-row.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { WasteProcessingTypeValue } from '#domain/organisations/model.js'
 * @import { AggregatedExportActivity, AggregatedRecyclingActivity, AggregatedWasteSent } from '#reports/domain/aggregation/aggregate-report-detail.js'
 * @import { Report } from '#reports/repository/port.js'
 * @import { Cadence } from '#reports/domain/cadence.js'
 * @import { OperatorCategory } from '#reports/domain/operator-category.js'
 * @import { ReportableWasteRecordState } from '#reports/domain/aggregation/aggregate-report-detail.js'
 * @import { WasteRecordState } from '../repository/port.js'
 * @import { DuplicatedRow, StoredRowState } from './duplicated-row.js'
 */

/**
 * A state the summary log holds, as a recount reads it.
 *
 * @typedef {Pick<WasteRecordState, 'rowId' | 'wasteRecordType' | 'data'>} LogState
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
 * What a stored report says of how it was made, and the figures it stores.
 *
 * @typedef {{
 *   year: Year,
 *   cadence: Cadence,
 *   period: number,
 *   wasteProcessingType: WasteProcessingTypeValue,
 *   figures: TonnageFigures
 * }} MeasuredReport
 */

/** @type {ReadonlyArray<string>} */
const CADENCES = Object.values(CADENCE)

/** @type {ReadonlyArray<string>} */
const WASTE_PROCESSING_TYPES = Object.values(WASTE_PROCESSING_TYPE)

/**
 * @param {string} cadence
 * @returns {cadence is Cadence}
 */
const isCadence = (cadence) => CADENCES.includes(cadence)

/**
 * @param {string | undefined} type
 * @returns {type is WasteProcessingTypeValue}
 */
const isWasteProcessingType = (type) =>
  type !== undefined && WASTE_PROCESSING_TYPES.includes(type)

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
 * @type {Readonly<Record<WasteProcessingTypeValue, Readonly<Record<Cadence, OperatorCategory>>>>}
 */
const OPERATOR_CATEGORY_BY_REPORT = Object.freeze({
  [WASTE_PROCESSING_TYPE.REPROCESSOR]: Object.freeze({
    [CADENCE.monthly]: OPERATOR_CATEGORY.REPROCESSOR,
    [CADENCE.quarterly]: OPERATOR_CATEGORY.REPROCESSOR_REGISTERED_ONLY
  }),
  [WASTE_PROCESSING_TYPE.EXPORTER]: Object.freeze({
    [CADENCE.monthly]: OPERATOR_CATEGORY.EXPORTER,
    [CADENCE.quarterly]: OPERATOR_CATEGORY.EXPORTER_REGISTERED_ONLY
  })
})

/**
 * The tonnage figures of a report's sections. A figure the aggregation leaves
 * to the operator to enter, such as a registered-only exporter's tonnage
 * received but not exported, is left out.
 *
 * @param {{
 *   recyclingActivity: Pick<AggregatedRecyclingActivity, 'totalTonnageReceived'>,
 *   exportActivity?: Omit<AggregatedExportActivity, 'overseasSites' | 'unapprovedOverseasSites'>,
 *   wasteSent: Omit<AggregatedWasteSent, 'finalDestinations'>
 * }} sections
 * @returns {TonnageFigures}
 */
const tonnageFigures = ({ recyclingActivity, exportActivity, wasteSent }) => ({
  totalTonnageReceived: recyclingActivity.totalTonnageReceived,
  ...(exportActivity && {
    totalTonnageExported: exportActivity.totalTonnageExported,
    ...(exportActivity.tonnageReceivedNotExported !== null && {
      tonnageReceivedNotExported: exportActivity.tonnageReceivedNotExported
    }),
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
 * The stored report as the measurement reads it, or null where it does not
 * say which cadence or processing type it reports, or stores no figures.
 *
 * @param {Pick<Report, 'year' | 'cadence' | 'period' | 'wasteProcessingType' | 'recyclingActivity' | 'exportActivity' | 'wasteSent'>} report
 * @returns {MeasuredReport | null}
 */
export const measuredReportOf = ({
  year,
  cadence,
  period,
  wasteProcessingType,
  recyclingActivity,
  exportActivity,
  wasteSent
}) =>
  isCadence(cadence) &&
  isWasteProcessingType(wasteProcessingType) &&
  recyclingActivity &&
  wasteSent
    ? {
        year,
        cadence,
        period,
        wasteProcessingType,
        figures: tonnageFigures({
          recyclingActivity,
          exportActivity,
          wasteSent
        })
      }
    : null

/**
 * The report a recount follows the rules of.
 *
 * @typedef {{
 *   operatorCategory: OperatorCategory,
 *   cadence: Cadence,
 *   year: Year,
 *   period: number
 * }} RecountedReport
 */

/**
 * Recounts states by the rules a report of the kind given counts them by.
 *
 * @param {RecountedReport} report
 * @returns {(states: ReportableWasteRecordState[]) => TonnageFigures}
 */
export const recountAs =
  ({ operatorCategory, cadence, year, period }) =>
  (states) =>
    tonnageFigures(
      aggregateReportDetail(states, {
        operatorCategory,
        cadence,
        year,
        period,
        source: { summaryLogId: null, lastUploadedAt: null }
      })
    )

/**
 * @param {MeasuredReport} report
 * @returns {(states: ReportableWasteRecordState[]) => TonnageFigures}
 */
const figuresFor = ({ wasteProcessingType, cadence, year, period }) =>
  recountAs({
    operatorCategory: OPERATOR_CATEGORY_BY_REPORT[wasteProcessingType][cadence],
    cadence,
    year,
    period
  })

/** @param {TonnageFigures} figures */
const isAllZero = (figures) => Object.values(figures).every((v) => v === 0)

/**
 * @param {TonnageFigures} stored
 * @returns {(recount: TonnageFigures) => boolean}
 */
const matches = (stored) => (recount) =>
  Object.entries(recount).every(([name, value]) => stored[name] === value)

/** @param {{ wasteRecordType: string, rowId: string }} row */
const rowKey = ({ wasteRecordType, rowId }) =>
  JSON.stringify([wasteRecordType, rowId])

/**
 * The state of a row that a recount keeps. Where the states agree on their
 * data any one of them does. Otherwise it is the live state, or none where no
 * live state shows.
 *
 * @param {DuplicatedRow} row
 * @returns {StoredRowState | undefined}
 */
export const keptState = (row) =>
  differingFields(row.states).some((field) => field.startsWith('data.'))
    ? findLiveState(row.states)
    : row.states[0]

/**
 * The figures of a recount over the summary log's states that keeps one state
 * of each duplicated row, or null where a row whose states add figures to the
 * period keeps none.
 *
 * @param {(states: ReportableWasteRecordState[]) => TonnageFigures} figures
 * @param {LogState[]} undupedStates
 * @param {DuplicatedRow[]} rows
 * @returns {TonnageFigures | null}
 */
const keptRecount = (figures, undupedStates, rows) => {
  const addsFigures = (/** @type {DuplicatedRow} */ row) =>
    row.states.some(
      ({ data }) =>
        !isAllZero(figures([{ wasteRecordType: row.wasteRecordType, data }]))
    )
  const keptRows = rows.map((row) => ({ row, state: keptState(row) }))
  if (keptRows.some(({ row, state }) => !state && addsFigures(row))) {
    return null
  }
  const kept = keptRows.flatMap(({ row, state }) =>
    state ? [{ wasteRecordType: row.wasteRecordType, data: state.data }] : []
  )
  return figures([...undupedStates, ...kept])
}

/**
 * @param {TonnageFigures} stated
 * @param {TonnageFigures} recounted
 * @returns {TonnageFigures}
 */
const difference = (stated, recounted) =>
  Object.fromEntries(
    Object.entries(stated).map(([name, value]) => [
      name,
      toNumber(subtract(value, recounted[name]))
    ])
  )

/**
 * How far a summary log's duplicated rows overstate a report created from it.
 * The report's stored figures are compared with two recounts of the log's
 * states: one over every state, as a report reading the log counts them, and
 * one keeping a single state of each duplicated row. Stored figures that match
 * the second are not overstated, and those that match only the first are
 * overstated by the difference. Figures that match neither are undetermined.
 *
 * @param {MeasuredReport} report
 * @param {LogState[]} logStates - every state the log holds
 * @param {DuplicatedRow[]} rows - the log's duplicated rows
 * @returns {ReportOverstatement}
 */
export const measureReportOverstatement = (report, logStates, rows) => {
  const figures = figuresFor(report)
  const duplicated = new Set(rows.map(rowKey))
  const kept = keptRecount(
    figures,
    logStates.filter((state) => !duplicated.has(rowKey(state))),
    rows
  )
  const matchesStored = matches(report.figures)

  if (kept && matchesStored(kept)) {
    return {
      outcome: REPORT_OVERSTATEMENT.NOT_OVERSTATED,
      overstatedTonnage: {}
    }
  }
  const everyState = figures(logStates)
  if (kept && matchesStored(everyState)) {
    return {
      outcome: REPORT_OVERSTATEMENT.OVERSTATED,
      overstatedTonnage: difference(everyState, kept)
    }
  }
  return { outcome: REPORT_OVERSTATEMENT.UNDETERMINED, overstatedTonnage: {} }
}
