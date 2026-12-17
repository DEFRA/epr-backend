import { add, subtract, toNumber } from '#common/helpers/decimal-utils.js'
import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { aggregateReportDetail } from '#reports/domain/aggregation/aggregate-report-detail.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { OPERATOR_CATEGORY } from '#reports/domain/operator-category.js'

import { differingFields, findLiveState } from './duplicated-row.js'

/**
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { WasteProcessingTypeValue } from '#domain/organisations/model.js'
 * @import { AggregatedReportDetail } from '#reports/domain/aggregation/aggregate-report-detail.js'
 * @import { Report } from '#reports/repository/port.js'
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
 *   wasteProcessingType: WasteProcessingTypeValue,
 *   createdAt: Date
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
 * The stored report as the measurement reads it, or null where it does not
 * say which cadence or processing type it reports.
 *
 * @param {Pick<Report, 'id' | 'year' | 'cadence' | 'period' | 'wasteProcessingType'> & {
 *   status: { created: { at: string } }
 * }} report
 * @returns {MeasuredReport | null}
 */
export const measuredReportOf = ({
  id,
  year,
  cadence,
  period,
  wasteProcessingType,
  status
}) =>
  isCadence(cadence) && isWasteProcessingType(wasteProcessingType)
    ? {
        id,
        year,
        cadence,
        period,
        wasteProcessingType,
        createdAt: new Date(status.created.at)
      }
    : null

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
 * A state's write time comes from its document id, which holds whole seconds.
 */
const WRITE_TIME_RESOLUTION_MS = 1000

/**
 * Whether a report created at the time given counted a state, or null where
 * the state was written in the second the report was created.
 *
 * @param {Date} createdAt
 * @returns {(state: StoredRowState) => boolean | null}
 */
const countedByReportCreatedAt = (createdAt) => (state) => {
  const written = state.writtenAt.getTime()
  if (written + WRITE_TIME_RESOLUTION_MS <= createdAt.getTime()) {
    return true
  }
  return written > createdAt.getTime() ? false : null
}

/**
 * The states of a row that a report counted, and the one of them a recount
 * keeps. Where the states agree on their data a report reads nothing else, so
 * any counted state does. Otherwise the recount keeps the live state, so the
 * row is unresolved where no live state shows or the report did not count it.
 * A row is also unresolved where it cannot be told whether the report counted
 * one of its states.
 *
 * @param {MeasuredReport} report
 * @param {DuplicatedRow} row
 * @returns {{ counted: StoredRowState[], kept: StoredRowState | null } | null}
 */
const resolveRow = (report, row) => {
  const countedBy = countedByReportCreatedAt(report.createdAt)
  if (row.states.some((state) => countedBy(state) === null)) {
    return null
  }
  const counted = row.states.filter(countedBy)
  if (counted.length === 0) {
    return { counted, kept: null }
  }
  if (!differingFields(row.states).some((field) => field.startsWith('data.'))) {
    return { counted, kept: counted[0] }
  }
  const live = findLiveState(row.states)
  return live && counted.includes(live) ? { counted, kept: live } : null
}

/**
 * How far a summary log's duplicated rows overstate a report created from it.
 * Report figures are sums over rows, fixed when the report is created, so the
 * overstatement is the figures of the duplicated rows' states that existed
 * then less those of the states the recount keeps.
 *
 * @param {MeasuredReport} report
 * @param {DuplicatedRow[]} rows
 * @returns {ReportOverstatement}
 */
export const measureReportOverstatement = (report, rows) => {
  const figures = figuresFor(report)
  const resolutions = rows.map((row) => ({
    row,
    resolution: resolveRow(report, row)
  }))

  const unresolvedInPeriod = resolutions
    .filter(({ resolution }) => resolution === null)
    .some(({ row }) =>
      row.states.some(
        (state) =>
          !isAllZero(figures([{ wasteRecordType: row.wasteRecordType, state }]))
      )
    )

  const resolved = resolutions.flatMap(({ row, resolution }) =>
    resolution ? [{ wasteRecordType: row.wasteRecordType, ...resolution }] : []
  )
  const stated = figures(
    resolved.flatMap(({ wasteRecordType, counted }) =>
      counted.map((state) => ({ wasteRecordType, state }))
    )
  )
  const recounted = figures(
    resolved.flatMap(({ wasteRecordType, kept }) =>
      kept ? [{ wasteRecordType, state: kept }] : []
    )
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
