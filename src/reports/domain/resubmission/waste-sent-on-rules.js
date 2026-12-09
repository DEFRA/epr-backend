import { countsTowardsWasteSentOn } from '../aggregation/aggregate-waste-sent-on.js'
import { SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY } from '../aggregation/fields-by-operator-category.js'
import { formatAddress } from '../aggregation/helpers.js'
import { REPORTED_DATA_FIELDS } from './reported-data-equivalence.js'
import { sectionRules } from './section-rules.js'

/**
 * @import { OperatorCategory } from '../operator-category.js'
 * @import { ReportingPeriod } from '../reporting-period.js'
 * @import { SectionRules } from './row-differences.js'
 */

const DESTINATION = /** @type {any} */ (REPORTED_DATA_FIELDS.wasteSent)
  .finalDestinations[0]

/**
 * @param {OperatorCategory} operatorCategory
 * @param {ReportingPeriod} period
 * @returns {SectionRules}
 */
export const wasteSentOnRules = (operatorCategory, period) =>
  sectionRules({
    dateField:
      SECTION_DATE_FIELDS_BY_OPERATOR_CATEGORY[operatorCategory].wasteSentOn,
    period,
    countsInReport: countsTowardsWasteSentOn,
    sources: [
      [DESTINATION.recipientName, { rowFields: ['FINAL_DESTINATION_NAME'] }],
      [
        DESTINATION.facilityType,
        { rowFields: ['FINAL_DESTINATION_FACILITY_TYPE'] }
      ],
      [
        DESTINATION.address,
        {
          rowFields: [
            'FINAL_DESTINATION_ADDRESS',
            'FINAL_DESTINATION_POSTCODE'
          ],
          read: (data) =>
            formatAddress(
              data.FINAL_DESTINATION_ADDRESS,
              data.FINAL_DESTINATION_POSTCODE
            )
        }
      ],
      [
        DESTINATION.tonnageSentOn,
        { rowFields: ['TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON'] }
      ]
    ]
  })
