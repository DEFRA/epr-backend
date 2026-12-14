import { coerceWasteRecordsForRead } from '../aggregation/coerce-waste-record.js'
import { isExporterCategory } from '../operator-category.js'
import { periodBounds } from '../reporting-period.js'
import { compareSectionRows } from './row-differences.js'
import {
  wasteExportedRules,
  wasteRepatriatedRules
} from './waste-exported-rules.js'
import { wasteReceivedRules } from './waste-received-rules.js'
import { wasteSentOnRules } from './waste-sent-on-rules.js'

/**
 * @import { PeriodRef } from '../period-key.js'
 * @import { OperatorCategory } from '../operator-category.js'
 * @import { Cadence } from '../cadence.js'
 * @import { ComparableRow } from './row-differences.js'
 */

/**
 * The rows that differ between two submissions, by report section; a section
 * with no differing row is left out.
 *
 * @param {object} params
 * @param {OperatorCategory} params.operatorCategory
 * @param {PeriodRef} params.period
 * @param {ComparableRow[]} params.before
 * @param {ComparableRow[]} params.after
 */
export const sectionDifferences = ({
  operatorCategory,
  period: { year, cadence, period },
  before,
  after
}) => {
  const bounds = periodBounds(/** @type {Cadence} */ (cadence), year, period)
  const [beforeRows, afterRows] = [before, after].map(coerceWasteRecordsForRead)

  const rulesBySection = {
    wasteReceived: wasteReceivedRules(operatorCategory, bounds),
    ...(isExporterCategory(operatorCategory) && {
      wasteExported: wasteExportedRules(operatorCategory, bounds),
      wasteRepatriated: wasteRepatriatedRules(operatorCategory, bounds)
    }),
    wasteSentOn: wasteSentOnRules(operatorCategory, bounds)
  }

  return Object.fromEntries(
    Object.entries(rulesBySection)
      .map(([section, rules]) => [
        section,
        compareSectionRows(rules, beforeRows, afterRows)
      ])
      .filter(([, rows]) => rows.length > 0)
  )
}
