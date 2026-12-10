import { toNumber } from '#common/helpers/decimal-utils.js'
import {
  ZERO_TONNAGE,
  addTonnage,
  toRoundedTonnage
} from '#common/helpers/rounded-tonnage.js'
import {
  formatAddress,
  groupAndSum,
  isTonnageGreaterThanZero
} from './helpers.js'
import { WASTE_RECORD_TYPE } from '#domain/waste-records/model.js'

/**
 * @import { ReportableWasteRecordState } from './aggregate-report-detail.js'
 */

/**
 * @param {ReportableWasteRecordState[]} validEntries
 */
function sumByFacilityType(validEntries) {
  let toReprocessorDecimal = ZERO_TONNAGE
  let toExporterDecimal = ZERO_TONNAGE
  let toAnotherSiteDecimal = ZERO_TONNAGE

  for (const { data } of validEntries) {
    const tonnage = toRoundedTonnage(data.TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON)
    const facilityType = data.FINAL_DESTINATION_FACILITY_TYPE

    if (facilityType === 'Reprocessor') {
      toReprocessorDecimal = addTonnage(toReprocessorDecimal, tonnage)
    } else if (facilityType === 'Exporter') {
      toExporterDecimal = addTonnage(toExporterDecimal, tonnage)
    } else {
      toAnotherSiteDecimal = addTonnage(toAnotherSiteDecimal, tonnage)
    }
  }

  return { toReprocessorDecimal, toExporterDecimal, toAnotherSiteDecimal }
}

/**
 * Whether a row adds to the report's waste sent on once it is in the period.
 *
 * @param {ReportableWasteRecordState} record
 */
export const countsTowardsWasteSentOn = ({ wasteRecordType, data }) =>
  wasteRecordType === WASTE_RECORD_TYPE.SENT_ON &&
  isTonnageGreaterThanZero(toNumber(data.TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON))

/**
 * @param {ReportableWasteRecordState[]} wasteSentOnRecords
 */
export function aggregateWasteSentOn(wasteSentOnRecords) {
  const validEntries = wasteSentOnRecords.filter(countsTowardsWasteSentOn)

  const { toReprocessorDecimal, toExporterDecimal, toAnotherSiteDecimal } =
    sumByFacilityType(validEntries)

  const finalDestinations = groupAndSum(
    validEntries,
    ({ data }) =>
      [
        data.FINAL_DESTINATION_NAME,
        data.FINAL_DESTINATION_FACILITY_TYPE,
        formatAddress(
          data.FINAL_DESTINATION_ADDRESS,
          data.FINAL_DESTINATION_POSTCODE
        )
      ].join('\x00'),
    ({ data }) => ({
      recipientName: data.FINAL_DESTINATION_NAME,
      facilityType: data.FINAL_DESTINATION_FACILITY_TYPE,
      address: formatAddress(
        data.FINAL_DESTINATION_ADDRESS,
        data.FINAL_DESTINATION_POSTCODE
      )
    }),
    ({ data }) => toRoundedTonnage(data.TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON)
  ).map(({ tonnageDecimal, ...rest }) => ({
    ...rest,
    tonnageSentOn: toNumber(tonnageDecimal)
  }))

  return {
    tonnageSentToReprocessor: toNumber(toReprocessorDecimal),
    tonnageSentToExporter: toNumber(toExporterDecimal),
    tonnageSentToAnotherSite: toNumber(toAnotherSiteDecimal),
    finalDestinations
  }
}
