import { RECEIVED_LOADS_FIELDS as FIELDS } from './fields.js'

/**
 * Headings of the 2026 template's (V5.1) Exported tab, for the columns a
 * download names a load by. A cell's line breaks become spaces, and Row ID
 * drops its "(Automatically generated)".
 */
export const RECEIVED_LOADS_HEADINGS_2026 = Object.freeze({
  [FIELDS.ROW_ID]: 'Row ID',
  [FIELDS.DATE_RECEIVED_FOR_EXPORT]: 'Date received for export',
  [FIELDS.TONNAGE_RECEIVED_FOR_EXPORT]:
    'Tonnage of UK packaging waste received for export (Automatically calculated)',
  [FIELDS.DATE_OF_EXPORT]: 'Date of export',
  [FIELDS.CONTAINER_NUMBER]:
    'Container or trailer number, or IMO vessel number if bulk shipment',
  [FIELDS.OSR_ID]: "Approved overseas reprocessor's ID",
  [FIELDS.YOUR_REFERENCE]: 'Your reference'
})
