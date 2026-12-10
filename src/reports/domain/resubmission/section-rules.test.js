import { toYear } from '#common/helpers/dates/year.js'
import { SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY } from '../aggregation/fields-by-operator-category.js'
import { OPERATOR_CATEGORY } from '../operator-category.js'
import { periodBounds } from '../reporting-period.js'
import {
  comparedReportFieldPaths,
  reportFieldSpec
} from './reported-data-equivalence.js'
import { DERIVED_REPORT_FIELDS } from './section-rules.js'
import {
  wasteExportedRules,
  wasteRepatriatedRules
} from './waste-exported-rules.js'
import { wasteReceivedRules } from './waste-received-rules.js'
import { wasteSentOnRules } from './waste-sent-on-rules.js'

const JANUARY = periodBounds('monthly', toYear(2026), 1)

const allRules = (category) => {
  const exporter = SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY[category]
  return [
    wasteReceivedRules(category, JANUARY),
    wasteSentOnRules(category, JANUARY),
    ...('wasteExported' in exporter
      ? [
          wasteExportedRules(category, JANUARY),
          wasteRepatriatedRules(category, JANUARY)
        ]
      : [])
  ]
}

describe('section rules', () => {
  it('names every compared report field, either fed by a rule or derived from one that is', () => {
    const fed = new Set(
      Object.keys(OPERATOR_CATEGORY).flatMap((category) =>
        allRules(category).flatMap(({ reportFields }) => reportFields)
      )
    )
    const derived = new Set(Object.keys(DERIVED_REPORT_FIELDS))

    const unaccountedFor = comparedReportFieldPaths().filter(
      (path) => !fed.has(path) && !derived.has(path)
    )

    expect(unaccountedFor).toEqual([])
  })

  it('does not list as derived a field a rule already feeds', () => {
    const fed = new Set(
      Object.keys(OPERATOR_CATEGORY).flatMap((category) =>
        allRules(category).flatMap(({ reportFields }) => reportFields)
      )
    )

    expect(
      Object.keys(DERIVED_REPORT_FIELDS).filter((p) => fed.has(p))
    ).toEqual([])
  })

  it.each(Object.keys(OPERATOR_CATEGORY))(
    'has rules for exactly the report sections %s has a date field for',
    (category) => {
      const withEveryRow = allRules(category).map(({ dateField }) => dateField)
      expect(withEveryRow.sort()).toEqual(
        Object.values(SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY[category]).sort()
      )
    }
  )
})

describe('reportFieldSpec', () => {
  it('reads a list field through to its item', () => {
    expect(reportFieldSpec('recyclingActivity.suppliers.supplierName')).toBe(
      'text'
    )
  })

  it('rejects a path that is not a report field', () => {
    expect(() => reportFieldSpec('recyclingActivity.nonsense')).toThrow(
      'Unknown report field: recyclingActivity.nonsense'
    )
  })
})
