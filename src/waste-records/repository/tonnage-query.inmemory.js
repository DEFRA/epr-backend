import { getMonthNames } from '#common/helpers/date-formatter.js'
import { add, toNumber } from '#common/helpers/decimal-utils.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/domain/model.js'

/** @import { ProcessingType } from '#domain/summary-logs/meta-fields.js' */
/** @import { WasteRecordType } from '#waste-records/domain/model.js' */
/** @import { RegistrationTonnage, SubmittedRowState, SummaryLogRowStatesRepository, TonnageQuery } from './port.js' */

/**
 * @typedef {{
 *   wasteRecordType: WasteRecordType
 *   type: 'Exporter' | 'Reprocessor'
 *   dateField: string
 *   tonnageOf: (data: Record<string, unknown>) => unknown
 * }} CountedRows
 */

/**
 * Which rows of each template count towards tonnage, and what each counts.
 *
 * @type {Partial<Record<ProcessingType, CountedRows>>}
 */
const COUNTED_ROWS = {
  [PROCESSING_TYPES.EXPORTER]: {
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    type: 'Exporter',
    dateField: 'DATE_OF_EXPORT',
    tonnageOf: (data) =>
      data.DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE === 'Yes'
        ? data.TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR
        : data.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED
  },
  [PROCESSING_TYPES.REPROCESSOR_INPUT]: {
    wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
    type: 'Reprocessor',
    dateField: 'DATE_RECEIVED_FOR_REPROCESSING',
    tonnageOf: (data) => data.TONNAGE_RECEIVED_FOR_RECYCLING
  },
  [PROCESSING_TYPES.REPROCESSOR_OUTPUT]: {
    wasteRecordType: WASTE_RECORD_TYPE.PROCESSED,
    type: 'Reprocessor',
    dateField: 'DATE_LOAD_LEFT_SITE',
    tonnageOf: (data) =>
      data.ADD_PRODUCT_WEIGHT === 'Yes'
        ? data.PRODUCT_UK_PACKAGING_WEIGHT_PROPORTION
        : 0
  }
}

const monthNames = getMonthNames()

const DATE_OR_UTC_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}:\d{2}(\.\d+)?Z?)?$/

/**
 * @param {unknown} value
 * @returns {Date | null} the UTC calendar day the value names, if it exists
 */
const readDate = (value) => {
  const day =
    typeof value === 'string' ? DATE_OR_UTC_TIMESTAMP.exec(value)?.[1] : null
  if (!day) {
    return null
  }
  const date = new Date(day)
  const exists =
    !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day)
  return exists ? date : null
}

/**
 * @param {SubmittedRowState} rowState
 * @returns {RegistrationTonnage | null} null for a row that counts nothing
 */
const tonnageOfRow = ({
  organisationNumber,
  registrationNumber,
  wasteRecordType,
  processingType,
  data
}) => {
  const counted = COUNTED_ROWS[processingType]
  if (counted?.wasteRecordType !== wasteRecordType) {
    return null
  }
  const tonnage = counted.tonnageOf(data)
  const date = readDate(data[counted.dateField])
  const isPositive = typeof tonnage === 'number' && tonnage > 0
  if (!isPositive || !date) {
    return null
  }
  return {
    organisationNumber,
    registrationNumber,
    year: date.getUTCFullYear(),
    monthNumber: date.getUTCMonth() + 1,
    month: /** @type {string} */ (monthNames[date.getUTCMonth()]),
    type: counted.type,
    totalTonnage: tonnage
  }
}

/**
 * The in-memory adapter of the tonnage query, which sums the row states the
 * given repository holds.
 *
 * @param {SummaryLogRowStatesRepository} summaryLogRowStatesRepository
 * @returns {TonnageQuery}
 */
export const createInMemoryTonnageQuery = (summaryLogRowStatesRepository) => ({
  findRegistrationTonnages: async (summaryLogIds) => {
    /** @type {Map<string, RegistrationTonnage>} */
    const totals = new Map()

    for await (const rowState of summaryLogRowStatesRepository.streamRowStatesForSummaryLogs(
      summaryLogIds
    )) {
      const row = tonnageOfRow(rowState)
      if (!row) {
        continue
      }
      const { totalTonnage, ...group } = row
      const key = JSON.stringify(Object.values(group))
      const runningTotal = totals.get(key)?.totalTonnage ?? 0
      totals.set(key, {
        ...group,
        totalTonnage: toNumber(add(runningTotal, totalTonnage))
      })
    }

    return [...totals.values()]
  }
})
