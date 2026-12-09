import { isYes } from '#domain/summary-logs/table-schemas/shared/answers.js'
import {
  countsTowardsWasteExported,
  zeroPadOrsId
} from '../aggregation/aggregate-waste-exported.js'
import { SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY } from '../aggregation/fields-by-operator-category.js'
import { REPORTED_DATA_FIELDS } from './reported-data-equivalence.js'
import { sectionRules } from './section-rules.js'

/**
 * @import { ExporterCategory } from '../operator-category.js'
 * @import { ReportingPeriod } from '../reporting-period.js'
 * @import { SectionRules } from './row-differences.js'
 */

const EXPORT = /** @type {any} */ (REPORTED_DATA_FIELDS.exportActivity)
const TONNAGE = 'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED'
const REFUSED = 'WAS_THE_WASTE_REFUSED'
const STOPPED = 'WAS_THE_WASTE_STOPPED'

/**
 * An export's tonnage when its flags say it counts, else nothing.
 *
 * @param {(data: Record<string, any>) => boolean} counts
 */
const tonnageWhen = (counts) => (data) => (counts(data) ? data[TONNAGE] : 0)

/**
 * Waste exported: the site the load went to, and its tonnage split by
 * whether it was refused or stopped. The site's name, country and approval
 * come from the registry, not the row, so only its id is compared.
 *
 * @param {ExporterCategory} operatorCategory
 * @param {ReportingPeriod} period
 * @returns {SectionRules}
 */
export const wasteExportedRules = (operatorCategory, period) =>
  sectionRules({
    dateField:
      SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY[operatorCategory].wasteExported,
    period,
    countsInReport: countsTowardsWasteExported,
    sources: [
      [
        EXPORT.overseasSites[0].orsId,
        {
          rowFields: ['OSR_ID'],
          read: ({ OSR_ID }) => (OSR_ID ? zeroPadOrsId(OSR_ID) : null)
        }
      ],
      [EXPORT.totalTonnageExported, { rowFields: [TONNAGE] }],
      [
        EXPORT.tonnageRefusedAtDestination,
        {
          rowFields: [REFUSED, TONNAGE],
          read: tonnageWhen((data) => isYes(data[REFUSED]))
        }
      ],
      [
        EXPORT.tonnageStoppedDuringExport,
        {
          rowFields: [STOPPED, TONNAGE],
          read: tonnageWhen((data) => isYes(data[STOPPED]))
        }
      ],
      [
        EXPORT.totalTonnageRefusedOrStopped,
        {
          rowFields: [REFUSED, STOPPED, TONNAGE],
          read: tonnageWhen(
            (data) => isYes(data[REFUSED]) || isYes(data[STOPPED])
          )
        }
      ]
    ]
  })

/**
 * Waste repatriated: placed by the repatriation date, only the tonnage counts.
 *
 * @param {ExporterCategory} operatorCategory
 * @param {ReportingPeriod} period
 * @returns {SectionRules}
 */
export const wasteRepatriatedRules = (operatorCategory, period) =>
  sectionRules({
    dateField:
      SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY[operatorCategory]
        .wasteRepatriated,
    period,
    countsInReport: countsTowardsWasteExported,
    sources: [[EXPORT.tonnageRepatriated, { rowFields: [TONNAGE] }]]
  })
