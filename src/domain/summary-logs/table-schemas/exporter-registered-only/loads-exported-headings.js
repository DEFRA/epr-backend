import { LOADS_EXPORTED_FIELDS as FIELDS } from './fields.js'

/**
 * The 2026 template's headings for the Exported columns an incomplete load is
 * listed with, in template order, each on one line.
 */
export const LOADS_EXPORTED_HEADINGS_2026 = Object.freeze({
  [FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED]:
    'Tonnage of UK packaging waste exported (Recyclable proportion only)',
  [FIELDS.DATE_OF_EXPORT]: 'Date of export',
  [FIELDS.OSR_ID]: "Registered overseas reprocessor's ID",
  [FIELDS.WAS_THE_WASTE_REFUSED]:
    'Was the waste refused by the recipient destination?',
  [FIELDS.WAS_THE_WASTE_STOPPED]:
    'Was the waste stopped during the course of export?',
  [FIELDS.OSR_NAME]: 'Registered overseas reprocessor’s site name',
  [FIELDS.OSR_COUNTRY]: "Registered overseas reprocessor's country",
  [FIELDS.CONTAINER_NUMBER]:
    'Container or trailer number, or IMO vessel number if bulk shipment'
})
