import { add, toNumber } from '#common/helpers/decimal-utils.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { generateAllPeriodsForYear } from '#reports/domain/generate-reporting-periods.js'
import { OPERATOR_CATEGORY } from '#reports/domain/operator-category.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'

import { keptState, recountAs } from './report-overstatement.js'

/**
 * @import { Cadence } from '#reports/domain/cadence.js'
 * @import { OperatorCategory } from '#reports/domain/operator-category.js'
 * @import { DuplicatedRow } from './duplicated-row.js'
 * @import { TonnageFigures } from './report-overstatement.js'
 */

/**
 * The kind of report each template's rows are counted in. A registered-only
 * template reports quarterly, and every other monthly.
 *
 * @type {Readonly<Record<string, { operatorCategory: OperatorCategory, cadence: Cadence }>>}
 */
const REPORT_KIND_BY_PROCESSING_TYPE = Object.freeze({
  [PROCESSING_TYPES.REPROCESSOR_INPUT]: {
    operatorCategory: OPERATOR_CATEGORY.REPROCESSOR,
    cadence: CADENCE.monthly
  },
  [PROCESSING_TYPES.REPROCESSOR_OUTPUT]: {
    operatorCategory: OPERATOR_CATEGORY.REPROCESSOR,
    cadence: CADENCE.monthly
  },
  [PROCESSING_TYPES.EXPORTER]: {
    operatorCategory: OPERATOR_CATEGORY.EXPORTER,
    cadence: CADENCE.monthly
  },
  [PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY]: {
    operatorCategory: OPERATOR_CATEGORY.REPROCESSOR_REGISTERED_ONLY,
    cadence: CADENCE.quarterly
  },
  [PROCESSING_TYPES.EXPORTER_REGISTERED_ONLY]: {
    operatorCategory: OPERATOR_CATEGORY.EXPORTER_REGISTERED_ONLY,
    cadence: CADENCE.quarterly
  }
})

/**
 * @param {TonnageFigures[]} figures
 * @returns {TonnageFigures}
 */
export const sumFigures = (figures) => {
  /** @type {TonnageFigures} */
  const sums = {}
  for (const [name, value] of figures.flatMap(Object.entries)) {
    sums[name] = toNumber(add(sums[name] ?? 0, value))
  }
  return sums
}

/**
 * The tonnage a row's extra states count a second time, summed over every
 * report period of its ledger's year by the rules its template reports by. A
 * row whose states differ in data and show no live state counts nothing,
 * because which state is extra cannot be told.
 *
 * @param {DuplicatedRow} row
 * @returns {TonnageFigures}
 */
const extraTonnageOfRow = (row) => {
  const kept = keptState(row)
  const extras = row.states.filter((state) => kept && state !== kept)
  return sumFigures(
    extras.flatMap(({ processingType, data }) => {
      const kind = REPORT_KIND_BY_PROCESSING_TYPE[processingType]
      if (!kind) {
        return []
      }
      return generateAllPeriodsForYear(kind.cadence, row.ledgerId.year).map(
        ({ period }) =>
          recountAs({ ...kind, year: row.ledgerId.year, period })([
            { wasteRecordType: row.wasteRecordType, data }
          ])
      )
    })
  )
}

/**
 * The tonnage the extra states of the rows given count a second time.
 *
 * @param {DuplicatedRow[]} rows
 * @returns {TonnageFigures}
 */
export const extraTonnageOf = (rows) => sumFigures(rows.map(extraTonnageOfRow))
