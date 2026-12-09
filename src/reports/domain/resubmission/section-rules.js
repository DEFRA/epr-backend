import { isDateInRange } from '../aggregation/filter-records-by-date.js'
import { isExcluded } from './reported-data-equivalence.js'

/**
 * @import { ReportingPeriod } from '../reporting-period.js'
 * @import { ComparableRow, CountedField, SectionRules } from './row-differences.js'
 * @import { FieldSpec } from './reported-data-equivalence.js'
 *
 * A report field's classification in `REPORTED_DATA_FIELDS` with the row
 * fields that feed it.
 * @typedef {[FieldSpec, Omit<CountedField, 'kind'>]} ReportFieldSource
 */

/**
 * Rules for one report section: the fields the resubmission check counts,
 * each fed by the row fields the aggregation reads, and the rows the
 * aggregation counts once the section's date puts them in the period.
 *
 * @param {object} params
 * @param {string} params.dateField
 * @param {ReportingPeriod} params.period
 * @param {(row: ComparableRow) => boolean} params.countsInReport
 * @param {ReportFieldSource[]} params.sources
 * @returns {SectionRules}
 */
export const sectionRules = ({
  dateField,
  period,
  countsInReport,
  sources
}) => ({
  dateField,
  isDatedInPeriod: ({ data }) => isDateInRange(data[dateField], period),
  countsInReport,
  countedFields: sources
    .filter(([spec]) => !isExcluded(spec))
    .map(([spec, source]) => ({
      ...source,
      kind: spec === 'text' ? 'text' : 'exact'
    }))
})
