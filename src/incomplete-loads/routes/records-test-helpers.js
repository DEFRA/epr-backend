import { toYear } from '#common/helpers/dates/year.js'
import {
  allowFutureDates,
  openNextYear,
  PREVIOUS_YEAR_ACCREDITATION_NUMBER,
  setupWasteBalanceIntegrationEnvironment
} from '#routes/v1/organisations/registrations/summary-logs/integration-test-helpers.js'

export const ACCREDITED_HEADER =
  'Row ID,Linked from this year\'s row ID,Date received for export,Tonnage of UK packaging waste received for export (Automatically calculated),Date of export,"Container or trailer number, or IMO vessel number if bulk shipment",Approved overseas reprocessor\'s ID,Your reference'

export const REGISTERED_ONLY_HEADER =
  'Row ID,Linked from this year\'s row ID,Tonnage of UK packaging waste exported (Recyclable proportion only),Date of export,Registered overseas reprocessor\'s ID,"Container or trailer number, or IMO vessel number if bulk shipment"'

/** An accredited exporter's 2026 load exported, but not yet received by the reprocessor. */
export const EXPORTED_IN_DECEMBER_2026 = {
  interimSite: 'No',
  osrId: 100,
  exportTonnage: 25,
  exportDate: '2026-12-28',
  exportControls: 'Article 18 (Green list)',
  baselCode: 'B3020',
  customsCode: '123456',
  containerNumber: 'CONT123456',
  wasteRefused: 'No',
  wasteStopped: 'No'
}

export const COMPLETE_ACCREDITED_2026_LOAD = {
  ...EXPORTED_IN_DECEMBER_2026,
  dateReceivedByOsr: '2026-12-30'
}

export const COMPLETE_REGISTERED_ONLY_2026_LOAD = {
  WAS_THE_WASTE_REFUSED: 'No',
  WAS_THE_WASTE_STOPPED: 'No'
}

/** An accredited exporter accredited in both 2026 and 2027, uploading in 2027. */
export const setupAccreditedInBothYears = async () => {
  openNextYear()
  allowFutureDates()
  return setupWasteBalanceIntegrationEnvironment({
    processingType: 'exporter',
    year: toYear(2027),
    previousYearAccreditationNumber: PREVIOUS_YEAR_ACCREDITATION_NUMBER
  })
}
