import { isDateInRange } from '../aggregation/filter-records-by-date.js'
import { isExcluded, reportFieldSpec } from './reported-data-equivalence.js'

/**
 * @import { ReportingPeriod } from '../reporting-period.js'
 * @import { ComparableRow, CountedField, SectionRules } from './row-differences.js'
 *
 * A report field's dotted path in `REPORTED_DATA_FIELDS` with the row fields
 * that feed it.
 * @typedef {[string, Omit<CountedField, 'kind'>]} ReportFieldSource
 */

/**
 * Compared report fields that no row feeds directly: each is computed from
 * the fields rows do feed, so a change to it always follows from one of them.
 */
export const DERIVED_REPORT_FIELDS = {
  'recyclingActivity.totalTonnageReceived':
    "Sum of the suppliers' tonnage received",
  'exportActivity.overseasSites.tonnageExported':
    'Per-site sum of the exported tonnage, grouped by the site id',
  'exportActivity.unapprovedOverseasSites.orsId':
    'The overseas site ids the registry does not approve, from the same id',
  'exportActivity.unapprovedOverseasSites.tonnageExported':
    'Per-site sum of the exported tonnage, grouped by the site id',
  'wasteSent.tonnageSentToReprocessor':
    'Sum of the sent-on tonnage by the destination facility type',
  'wasteSent.tonnageSentToExporter':
    'Sum of the sent-on tonnage by the destination facility type',
  'wasteSent.tonnageSentToAnotherSite':
    'Sum of the sent-on tonnage by the destination facility type'
}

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
  reportFields: sources.map(([path]) => path),
  countedFields: sources.flatMap(([path, source]) => {
    const spec = reportFieldSpec(path)
    return isExcluded(spec)
      ? []
      : [{ ...source, kind: spec === 'text' ? 'text' : 'exact' }]
  })
})
