import { columnsMissingOnPreviousYearRow } from '../linked-row.js'
import { RECEIVED_LOADS_FOR_EXPORT_2027 } from './exporter/received-loads-for-export.js'
import { LOADS_EXPORTED_2027 } from './exporter-registered-only/loads-exported.js'

/** @import {ReceivedLoadsField} from './exporter/fields.js' */
/** @import {LoadsExportedField} from './exporter-registered-only/fields.js' */

/**
 * @template {string} Field
 * @typedef {{
 *   description: string,
 *   row: Partial<Record<Field, unknown>>,
 *   missing: Field[]
 * }} MissingFieldsCase
 */

/** @type {Partial<Record<ReceivedLoadsField, unknown>>} */
const COMPLETE_RECEIVED_LOAD = {
  DATE_RECEIVED_FOR_EXPORT: '2026-11-02',
  EWC_CODE: '15 01 01',
  DESCRIPTION_WASTE: 'Baled cardboard',
  WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'No',
  GROSS_WEIGHT: 10,
  TARE_WEIGHT: 1,
  PALLET_WEIGHT: 0,
  NET_WEIGHT: 9,
  BAILING_WIRE_PROTOCOL: 'No',
  HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: 'Actual weight (100%)',
  WEIGHT_OF_NON_TARGET_MATERIALS: 0,
  RECYCLABLE_PROPORTION_PERCENTAGE: 1,
  TONNAGE_RECEIVED_FOR_EXPORT: 9
}

/** @type {MissingFieldsCase<ReceivedLoadsField>[]} */
const RECEIVED_LOAD_CASES = [
  {
    description: 'a load received but not yet exported',
    row: {},
    missing: []
  },
  {
    description: 'an exported load',
    row: {
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 8,
      DATE_OF_EXPORT: '2026-12-18',
      BASEL_EXPORT_CODE: 'B3020',
      OSR_ID: 101
    },
    missing: []
  },
  {
    description: 'no supplier details, which this rule does not require',
    row: {
      SUPPLIER_NAME: null,
      SUPPLIER_ADDRESS: null,
      SUPPLIER_POSTCODE: null,
      SUPPLIER_EMAIL: null,
      SUPPLIER_PHONE_NUMBER: null,
      ACTIVITIES_CARRIED_OUT_BY_SUPPLIER: null
    },
    missing: []
  },
  {
    description: 'no EWC code',
    row: { EWC_CODE: null },
    missing: ['EWC_CODE']
  },
  {
    description: 'the PRN question left on its placeholder',
    row: { WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'Choose option' },
    missing: ['WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE']
  },
  {
    description: 'a tonnage received of 0',
    row: { TONNAGE_RECEIVED_FOR_EXPORT: 0 },
    missing: []
  },
  {
    description:
      'a tonnage exported but no date of export or Basel export code',
    row: { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 8 },
    missing: ['DATE_OF_EXPORT', 'BASEL_EXPORT_CODE']
  },
  {
    description: 'a tonnage exported of 0 but no date of export',
    row: {
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 0,
      BASEL_EXPORT_CODE: 'B3020'
    },
    missing: ['DATE_OF_EXPORT']
  },
  {
    description:
      'a date of export but no tonnage exported, Basel export code or overseas reprocessor',
    row: { DATE_OF_EXPORT: '2026-12-18' },
    missing: [
      'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED',
      'BASEL_EXPORT_CODE',
      'OSR_ID'
    ]
  },
  {
    description: 'a date of export and a tonnage exported of 0',
    row: {
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 0,
      DATE_OF_EXPORT: '2026-12-18',
      BASEL_EXPORT_CODE: 'B3020',
      OSR_ID: 101
    },
    missing: []
  },
  {
    description: 'an overseas reprocessor but no date of export',
    row: { OSR_ID: 101 },
    missing: []
  },
  {
    description: 'the Basel export code left on its placeholder',
    row: {
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 8,
      DATE_OF_EXPORT: '2026-12-18',
      BASEL_EXPORT_CODE: 'Choose option',
      OSR_ID: 101
    },
    missing: ['BASEL_EXPORT_CODE']
  }
]

/** @type {Partial<Record<LoadsExportedField, unknown>>} */
const EXPORTED_LOAD = {
  TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 4.2,
  DATE_OF_EXPORT: '2026-12-18',
  OSR_ID: 101,
  BASEL_EXPORT_CODE: 'B3020'
}

/** @type {MissingFieldsCase<LoadsExportedField>[]} */
const LOAD_EXPORTED_CASES = [
  { description: 'nothing exported', row: {}, missing: [] },
  {
    description: 'only a Basel export code',
    row: { BASEL_EXPORT_CODE: 'B3020' },
    missing: []
  },
  { description: 'an exported load', row: EXPORTED_LOAD, missing: [] },
  {
    description: 'only a tonnage exported',
    row: { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 4.2 },
    missing: ['DATE_OF_EXPORT', 'OSR_ID', 'BASEL_EXPORT_CODE']
  },
  {
    description: 'only a tonnage exported of 0',
    row: { TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 0 },
    missing: ['DATE_OF_EXPORT', 'OSR_ID', 'BASEL_EXPORT_CODE']
  },
  {
    description: 'only a date of export',
    row: { DATE_OF_EXPORT: '2026-12-18' },
    missing: [
      'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED',
      'OSR_ID',
      'BASEL_EXPORT_CODE'
    ]
  },
  {
    description: 'only an overseas reprocessor',
    row: { OSR_ID: 101 },
    missing: [
      'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED',
      'DATE_OF_EXPORT',
      'BASEL_EXPORT_CODE'
    ]
  },
  {
    description: 'the Basel export code left on its placeholder',
    row: { ...EXPORTED_LOAD, BASEL_EXPORT_CODE: 'Choose option' },
    missing: ['BASEL_EXPORT_CODE']
  }
]

describe('linking.requiredOnPreviousYearRow', () => {
  describe('accredited RECEIVED_LOADS_FOR_EXPORT', () => {
    /** @param {Record<string, unknown>} row */
    const columnsMissingOn = (row) =>
      columnsMissingOnPreviousYearRow(
        row,
        RECEIVED_LOADS_FOR_EXPORT_2027.linking.requiredOnPreviousYearRow
      )

    it.for(RECEIVED_LOAD_CASES)(
      'lists $missing as missing on a 2026 row with $description',
      ({ row, missing }) => {
        expect(
          columnsMissingOn({ ...COMPLETE_RECEIVED_LOAD, ...row })
        ).toStrictEqual(missing)
      }
    )

    it('lists every blank column in template order', () => {
      /** @type {ReceivedLoadsField[]} */
      const missing = [
        'DATE_RECEIVED_FOR_EXPORT',
        'EWC_CODE',
        'DESCRIPTION_WASTE',
        'WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE',
        'GROSS_WEIGHT',
        'TARE_WEIGHT',
        'PALLET_WEIGHT',
        'NET_WEIGHT',
        'BAILING_WIRE_PROTOCOL',
        'HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION',
        'WEIGHT_OF_NON_TARGET_MATERIALS',
        'RECYCLABLE_PROPORTION_PERCENTAGE',
        'TONNAGE_RECEIVED_FOR_EXPORT',
        'DATE_OF_EXPORT',
        'BASEL_EXPORT_CODE'
      ]

      expect(
        columnsMissingOn({ TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 8 })
      ).toStrictEqual(missing)
    })
  })

  describe('registered-only LOADS_EXPORTED', () => {
    /** @param {Record<string, unknown>} row */
    const columnsMissingOn = (row) =>
      columnsMissingOnPreviousYearRow(
        row,
        LOADS_EXPORTED_2027.linking.requiredOnPreviousYearRow
      )

    it.for(LOAD_EXPORTED_CASES)(
      'lists $missing as missing on a 2026 row with $description',
      ({ row, missing }) => {
        expect(columnsMissingOn(row)).toStrictEqual(missing)
      }
    )
  })
})
