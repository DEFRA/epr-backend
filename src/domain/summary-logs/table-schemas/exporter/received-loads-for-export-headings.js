import { RECEIVED_LOADS_FIELDS as FIELDS } from './fields.js'

/**
 * The 2026 template's headings for the Exported columns an incomplete load is
 * listed with, in template order, each on one line.
 */
export const RECEIVED_LOADS_FOR_EXPORT_HEADINGS_2026 = Object.freeze({
  [FIELDS.DATE_RECEIVED_FOR_EXPORT]: 'Date received for export',
  [FIELDS.EWC_CODE]: 'EWC code',
  [FIELDS.DESCRIPTION_WASTE]: 'Description of waste received',
  [FIELDS.TONNAGE_RECEIVED_FOR_EXPORT]:
    'Tonnage of UK packaging waste received for export (Automatically calculated)',
  [FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED]:
    'Tonnage of UK packaging waste exported (Recyclable proportion only)',
  [FIELDS.DATE_OF_EXPORT]: 'Date of export',
  [FIELDS.CONTAINER_NUMBER]:
    'Container or trailer number, or IMO vessel number if bulk shipment',
  [FIELDS.OSR_ID]: "Approved overseas reprocessor's ID",
  [FIELDS.DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE]:
    'Did you export the waste through an interim site? (If yes, provide information in the next two columns)',
  [FIELDS.INTERIM_SITE_ID]: 'Interim site ID (If applicable)',
  [FIELDS.SUPPLIER_NAME]: 'Supplier name',
  [FIELDS.WAS_THE_WASTE_REFUSED]:
    'Was the waste refused by the recipient destination?',
  [FIELDS.WAS_THE_WASTE_STOPPED]:
    'Was the waste stopped during the course of export?',
  [FIELDS.YOUR_REFERENCE]: 'Your reference',
  [FIELDS.WEIGHBRIDGE_TICKET]: 'Weighbridge ticket number or scales reference',
  // The template misspells this one as "reprocesser's"
  [FIELDS.OSR_NAME]: "Approved overseas reprocessor's site name"
})
