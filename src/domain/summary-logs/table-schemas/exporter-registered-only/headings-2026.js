import { LOADS_EXPORTED_FIELDS as FIELDS } from './fields.js'

/**
 * Headings of the 2026 template's (V2.1) Exported (sections 2 and 3) tab, for
 * the columns a download names a load by. A cell's line breaks become spaces,
 * and Row ID drops its "(Automatically generated)".
 */
export const LOADS_EXPORTED_HEADINGS_2026 = Object.freeze({
  [FIELDS.ROW_ID]: 'Row ID',
  [FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED]:
    'Tonnage of UK packaging waste exported (Recyclable proportion only)',
  [FIELDS.DATE_OF_EXPORT]: 'Date of export',
  [FIELDS.OSR_ID]: "Registered overseas reprocessor's ID",
  [FIELDS.CONTAINER_NUMBER]:
    'Container or trailer number, or IMO vessel number if bulk shipment'
})
