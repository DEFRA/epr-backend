import { countsTowardsWasteReceived } from '../aggregation/aggregate-waste-received.js'
import {
  SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY,
  TONNAGE_RECEIVED_FIELD_BY_OPERATOR_CATEGORY
} from '../aggregation/fields-by-operator-category.js'
import { formatAddress } from '../aggregation/helpers.js'
import { REPORTED_DATA_FIELDS } from './reported-data-equivalence.js'
import { sectionRules } from './section-rules.js'

/**
 * @import { OperatorCategory } from '../operator-category.js'
 * @import { ReportingPeriod } from '../reporting-period.js'
 * @import { SectionRules } from './row-differences.js'
 */

const SUPPLIER = /** @type {any} */ (REPORTED_DATA_FIELDS.recyclingActivity)
  .suppliers[0]

/**
 * @param {OperatorCategory} operatorCategory
 * @param {ReportingPeriod} period
 * @returns {SectionRules}
 */
export const wasteReceivedRules = (operatorCategory, period) => {
  const tonnageField =
    TONNAGE_RECEIVED_FIELD_BY_OPERATOR_CATEGORY[operatorCategory]

  return sectionRules({
    dateField:
      SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY[operatorCategory].wasteReceived,
    period,
    countsInReport: (row) => countsTowardsWasteReceived(row, tonnageField),
    sources: [
      [SUPPLIER.supplierName, { rowFields: ['SUPPLIER_NAME'] }],
      [
        SUPPLIER.facilityType,
        { rowFields: ['ACTIVITIES_CARRIED_OUT_BY_SUPPLIER'] }
      ],
      [
        SUPPLIER.supplierAddress,
        {
          rowFields: ['SUPPLIER_ADDRESS', 'SUPPLIER_POSTCODE'],
          read: (data) =>
            formatAddress(data.SUPPLIER_ADDRESS, data.SUPPLIER_POSTCODE)
        }
      ],
      [SUPPLIER.supplierPhone, { rowFields: ['SUPPLIER_PHONE_NUMBER'] }],
      [SUPPLIER.supplierEmail, { rowFields: ['SUPPLIER_EMAIL'] }],
      [SUPPLIER.tonnageReceived, { rowFields: [tonnageField] }]
    ]
  })
}
