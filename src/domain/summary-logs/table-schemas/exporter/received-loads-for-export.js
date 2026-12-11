import Joi from 'joi'
import {
  MESSAGES,
  DROPDOWN_PLACEHOLDER,
  EWC_CODES,
  RECYCLABLE_PROPORTION_METHODS,
  WASTE_DESCRIPTIONS,
  WASTE_DESCRIPTIONS_2027,
  BASEL_CODES,
  EXPORT_CONTROLS,
  createRowIdSchema,
  createWeightFieldSchema,
  createYesNoFieldSchema,
  createDateFieldSchema,
  createThreeDigitIdSchema,
  createPercentageFieldSchema,
  createFreeTextFieldSchema,
  createEnumFieldSchema,
  toThreeDigitId,
  isYes,
  isAnswered,
  isDateNoLaterThan,
  YES_NO_VALUES,
  ANSWERED_LATER_ON_LINKED_ROW,
  CHARACTER_LIMIT,
  characterLimitSchemas,
  createCharacterLimitSchema
} from '../shared/index.js'
import {
  RECEIVED_LOADS_FIELDS as FIELDS,
  RECEIVED_LOADS_FIELDS_2027,
  ROW_ID_MINIMUMS,
  SUPPLIER_FIELDS
} from './fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { createRowTransformer } from '#domain/summary-logs/table-schemas/shared/create-row-transformer.js'
import { isFutureOverseasReceipt } from '#domain/summary-logs/future-dates.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { COMPLETE_CONDITION } from '#domain/summary-logs/linked-row.js'
import {
  NET_WEIGHT_MESSAGES,
  validateNetWeight
} from '../shared/validators/net-weight-validator.js'
import {
  TONNAGE_EXPORT_MESSAGES,
  validateTonnageExport
} from './validators/tonnage-export-validator.js'
import { ROW_OUTCOME } from '../validation-pipeline.js'
import {
  CLASSIFICATION_REASON,
  checkRequiredFields
} from '../shared/classify-helpers.js'
import { ORS_VALIDATION_DISABLED } from '../shared/classification-reason.js'
import { isAccreditedAtDates } from '#common/helpers/dates/accreditation.js'
import { roundToTwoDecimalPlaces } from '#common/helpers/decimal-utils.js'
import { isOrsApprovedAtDate } from '#overseas-sites/index.js'

/** @import {AccreditationValidity} from '#domain/organisations/accreditation.js' */
/** @import {ClassificationContext} from '../validation-pipeline.js' */
/** @import {ReceivedLoadsField} from './fields.js' */

/**
 * @param {Date | string} date
 * @param {AccreditationValidity | null} accreditation
 */
const isLiveOn = (date, accreditation) =>
  accreditation !== null && isAccreditedAtDates([date], accreditation)

/**
 * Each accreditation is live only within its own year, so an export date live
 * under either one is live under the accreditation of its year. A null
 * accreditation skips the check, as the validation pipeline's does.
 *
 * @param {Record<string, any>} data
 * @param {ClassificationContext} context
 */
const isOutsideItsAccreditations = (
  data,
  { accreditation, previousYearAccreditation = null }
) =>
  accreditation !== null &&
  !(
    isLiveOn(data[FIELDS.DATE_RECEIVED_BY_OSR], accreditation) &&
    (isLiveOn(data[FIELDS.DATE_OF_EXPORT], accreditation) ||
      isLiveOn(data[FIELDS.DATE_OF_EXPORT], previousYearAccreditation))
  )

/**
 * The overseas sites of the accreditation the load was exported under: the
 * previous year's when its export date is live under that one.
 *
 * @param {Record<string, any>} data
 * @param {ClassificationContext} context
 */
const overseasSitesExportedUnder = (data, context) =>
  context.previousYearAccreditation &&
  isLiveOn(data[FIELDS.DATE_OF_EXPORT], context.previousYearAccreditation)
    ? context.previousYearOverseasSites
    : context.overseasSites

const RECEIPT_COLUMNS = Object.freeze([
  FIELDS.DATE_RECEIVED_FOR_EXPORT,
  FIELDS.EWC_CODE,
  FIELDS.DESCRIPTION_WASTE,
  FIELDS.WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE,
  FIELDS.GROSS_WEIGHT,
  FIELDS.TARE_WEIGHT,
  FIELDS.PALLET_WEIGHT,
  FIELDS.NET_WEIGHT,
  FIELDS.BAILING_WIRE_PROTOCOL,
  FIELDS.HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION,
  FIELDS.WEIGHT_OF_NON_TARGET_MATERIALS,
  FIELDS.RECYCLABLE_PROPORTION_PERCENTAGE,
  FIELDS.TONNAGE_RECEIVED_FOR_EXPORT
])

/**
 * Fields required for waste balance calculation (per PAE-984 business spec).
 *
 * These are the core fields needed for tonnage calculation. Does NOT include:
 * - EXPORT_CONTROLS (audit/traceability, not required for tonnage)
 * - INTERIM_SITE_ID (only required when DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE == Yes)
 * - TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR (conditional, same as above)
 */
const WASTE_BALANCE_CONTENT_FIELDS = [
  ...RECEIPT_COLUMNS,
  FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
  FIELDS.DATE_OF_EXPORT,
  FIELDS.BASEL_EXPORT_CODE,
  FIELDS.CUSTOMS_CODES,
  FIELDS.CONTAINER_NUMBER,
  FIELDS.DATE_RECEIVED_BY_OSR,
  FIELDS.OSR_ID,
  FIELDS.DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE
]

const WASTE_BALANCE_FIELDS = [FIELDS.ROW_ID, ...WASTE_BALANCE_CONTENT_FIELDS]

/**
 * Validated supplementary fields - present in template, not required for waste
 * balance, but carry a validationSchema (VAL010) value rule below.
 *
 * INTERIM_SITE_ID and TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR are
 * conditionally required when DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE == Yes,
 * but we don't enforce this at the schema level since it would require
 * conditional validation logic. Including them as supplementary means rows
 * with incomplete interim site data will still be included in waste balance.
 *
 * EXPORT_CONTROLS is an audit field, not required for tonnage calculation.
 */
const VALIDATED_SUPPLEMENTARY_FIELDS = [
  FIELDS.INTERIM_SITE_ID,
  FIELDS.TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR,
  FIELDS.EXPORT_CONTROLS,
  FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED
]

/**
 * Supplementary columns present in the template but not required for waste
 * balance. Named in requiredHeaders only: no 2026 validationSchema rule and no
 * unfilledValues entry, so they keep the pass-through behaviour they had before
 * being named (asserted in the schema tests). The 2027 table limits the length
 * of the reference columns among them. WAS_THE_WASTE_REFUSED and
 * WAS_THE_WASTE_STOPPED are read by classifyForWasteBalance below.
 */
const NON_VALIDATED_SUPPLEMENTARY_FIELDS = [
  ...SUPPLIER_FIELDS,
  FIELDS.WAS_THE_WASTE_REFUSED,
  FIELDS.WAS_THE_WASTE_STOPPED,
  FIELDS.YOUR_REFERENCE,
  FIELDS.WEIGHBRIDGE_TICKET,
  FIELDS.WASTE_TRANSFER_NOTE,
  FIELDS.LOADING_SITE_NAME,
  FIELDS.LOADING_SITE_ADDRESS,
  FIELDS.LOADING_SITE_POSTCODE,
  FIELDS.LOADING_SITE_EMAIL,
  FIELDS.LOADING_SITE_PHONE_NUMBER,
  FIELDS.CARRIER_NAME,
  FIELDS.CBD,
  FIELDS.CARRIER_VEHICLE_REGISTRATION_NUMBER,
  FIELDS.OSR_NAME,
  FIELDS.OSR_COUNTRY,
  FIELDS.TONNAGE_RECEIVED_BY_OSR,
  FIELDS.BILL_OF_LANDING_REFERENCE_NUMBER,
  FIELDS.CUSTOMS_DECLARATION_NUMBER
]

/**
 * Table schema for RECEIVED_LOADS_FOR_EXPORT
 *
 * Tracks waste received for export. This schema defines:
 * - What counts as "unfilled" per field (unfilledValues)
 * - How to validate filled fields (validationSchema for VAL010)
 * - classifyForWasteBalance: classifies a row for waste balance inclusion (VAL011)
 */
export const RECEIVED_LOADS_FOR_EXPORT = {
  rowIdField: FIELDS.ROW_ID,
  wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
  sheetName: 'Exported',
  rowTransformer: createRowTransformer({
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    processingType: PROCESSING_TYPES.EXPORTER,
    rowIdField: FIELDS.ROW_ID
  }),

  /** Headings of the 2026 template (V5.1). */
  identifyingColumns: Object.freeze([
    { field: FIELDS.ROW_ID, heading: 'Row ID' },
    {
      field: FIELDS.DATE_RECEIVED_FOR_EXPORT,
      heading: 'Date received for export'
    },
    {
      field: FIELDS.TONNAGE_RECEIVED_FOR_EXPORT,
      heading:
        'Tonnage of UK packaging waste received for export (Automatically calculated)'
    },
    { field: FIELDS.DATE_OF_EXPORT, heading: 'Date of export' },
    {
      field: FIELDS.CONTAINER_NUMBER,
      heading:
        'Container or trailer number, or IMO vessel number if bulk shipment'
    },
    { field: FIELDS.OSR_ID, heading: "Approved overseas reprocessor's ID" },
    { field: FIELDS.YOUR_REFERENCE, heading: 'Your reference' }
  ]),

  requiredHeaders: [
    ...WASTE_BALANCE_FIELDS,
    ...VALIDATED_SUPPLEMENTARY_FIELDS,
    ...NON_VALIDATED_SUPPLEMENTARY_FIELDS
  ],

  /**
   * Per-field values that indicate "unfilled"
   *
   * Fields not listed use the default empty check (null, undefined, '').
   * Listed fields additionally treat these specific values as unfilled,
   * typically dropdown placeholder values from the Excel template.
   */
  unfilledValues: {
    [FIELDS.EWC_CODE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.DESCRIPTION_WASTE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.BAILING_WIRE_PROTOCOL]: DROPDOWN_PLACEHOLDER,
    [FIELDS.HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION]: DROPDOWN_PLACEHOLDER,
    [FIELDS.DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE]: DROPDOWN_PLACEHOLDER,
    [FIELDS.EXPORT_CONTROLS]: DROPDOWN_PLACEHOLDER,
    [FIELDS.BASEL_EXPORT_CODE]: DROPDOWN_PLACEHOLDER
    // The non-validated columns deliberately have no entry here, so a cell left
    // on 'Choose option' persists verbatim rather than normalising to null.
  },

  /**
   * VAL010: Validation schema for filled fields
   *
   * All fields are OPTIONAL - validation only applies to fields that have values.
   * Any failure here results in REJECTED (blocks entire submission).
   */
  validationSchema: Joi.object({
    [FIELDS.ROW_ID]: createRowIdSchema(
      ROW_ID_MINIMUMS.RECEIVED_LOADS_FOR_EXPORT
    ).optional(),
    [FIELDS.DATE_RECEIVED_FOR_EXPORT]: createDateFieldSchema(),
    [FIELDS.EWC_CODE]: createEnumFieldSchema(
      EWC_CODES,
      MESSAGES.MUST_BE_VALID_EWC_CODE
    ),
    [FIELDS.DESCRIPTION_WASTE]: createEnumFieldSchema(
      WASTE_DESCRIPTIONS,
      MESSAGES.MUST_BE_VALID_WASTE_DESCRIPTION
    ),
    [FIELDS.WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE]: createYesNoFieldSchema(),
    [FIELDS.GROSS_WEIGHT]: createWeightFieldSchema(),
    [FIELDS.TARE_WEIGHT]: createWeightFieldSchema(),
    [FIELDS.PALLET_WEIGHT]: createWeightFieldSchema(),
    [FIELDS.NET_WEIGHT]: createWeightFieldSchema(),
    [FIELDS.BAILING_WIRE_PROTOCOL]: createYesNoFieldSchema(),
    [FIELDS.HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION]: createEnumFieldSchema(
      RECYCLABLE_PROPORTION_METHODS,
      MESSAGES.MUST_BE_VALID_RECYCLABLE_PROPORTION_METHOD
    ),
    [FIELDS.WEIGHT_OF_NON_TARGET_MATERIALS]: createWeightFieldSchema(),
    [FIELDS.RECYCLABLE_PROPORTION_PERCENTAGE]: createPercentageFieldSchema(),
    [FIELDS.TONNAGE_RECEIVED_FOR_EXPORT]: createWeightFieldSchema(),
    [FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED]: createWeightFieldSchema(),
    [FIELDS.DATE_OF_EXPORT]: createDateFieldSchema(),
    [FIELDS.BASEL_EXPORT_CODE]: createEnumFieldSchema(
      BASEL_CODES,
      MESSAGES.MUST_BE_VALID_BASEL_CODE
    ),
    [FIELDS.CUSTOMS_CODES]: createFreeTextFieldSchema(),
    [FIELDS.CONTAINER_NUMBER]: createFreeTextFieldSchema(),
    [FIELDS.DATE_RECEIVED_BY_OSR]: createDateFieldSchema(
      isFutureOverseasReceipt
    ),
    [FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED]:
      createDateFieldSchema(),
    [FIELDS.OSR_ID]: createThreeDigitIdSchema(),
    [FIELDS.DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE]: createYesNoFieldSchema(),
    [FIELDS.INTERIM_SITE_ID]: createThreeDigitIdSchema(),
    [FIELDS.TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR]:
      createWeightFieldSchema(),
    [FIELDS.EXPORT_CONTROLS]: createEnumFieldSchema(
      EXPORT_CONTROLS,
      MESSAGES.MUST_BE_VALID_EXPORT_CONTROL
    )
  })
    .custom(validateNetWeight)
    .custom(validateTonnageExport)
    .unknown(true)
    .messages({
      ...NET_WEIGHT_MESSAGES,
      ...TONNAGE_EXPORT_MESSAGES
    })
    .prefs({ abortEarly: false }),

  classifyForWasteBalance: (
    /** @type {Record<string, any>} */ data,
    /** @type {ClassificationContext} */ context
  ) => {
    const missingResult = checkRequiredFields(
      data,
      WASTE_BALANCE_CONTENT_FIELDS,
      RECEIVED_LOADS_FOR_EXPORT.unfilledValues
    )
    if (missingResult) {
      return missingResult
    }

    if (isOutsideItsAccreditations(data, context)) {
      return {
        outcome: ROW_OUTCOME.IGNORED,
        reasons: [{ code: CLASSIFICATION_REASON.OUTSIDE_ACCREDITATION_PERIOD }]
      }
    }

    // A load that was stopped or refused never completed its export, so its
    // overseas site's approval status is moot — say which of the two happened
    // rather than reporting an ORS problem the operator cannot act on.
    //
    // These two read through isYes rather than comparing against
    // YES_NO_VALUES.YES like the checks below, because they are absent from
    // validationSchema and so reach here with whatever the cell held. The
    // report aggregation reads the same two columns the same way, so a stray
    // 'yes ' cannot count in one place and not the other.
    if (isYes(data[FIELDS.WAS_THE_WASTE_STOPPED])) {
      return {
        outcome: ROW_OUTCOME.EXCLUDED,
        reasons: [{ code: CLASSIFICATION_REASON.WASTE_STOPPED }]
      }
    }

    if (isYes(data[FIELDS.WAS_THE_WASTE_REFUSED])) {
      return {
        outcome: ROW_OUTCOME.EXCLUDED,
        reasons: [{ code: CLASSIFICATION_REASON.WASTE_REFUSED }]
      }
    }

    const overseasSites = overseasSitesExportedUnder(data, context)
    if (overseasSites !== ORS_VALIDATION_DISABLED) {
      const ors = overseasSites[toThreeDigitId(data[FIELDS.OSR_ID])]
      // VAL015: OSR_ID is not one of the registration's overseas sites.
      if (ors === undefined) {
        return {
          outcome: ROW_OUTCOME.EXCLUDED,
          reasons: [{ code: CLASSIFICATION_REASON.ORS_NOT_FOUND }]
        }
      }
      // VAL014: site is registered but its approval does not cover the export date.
      if (!isOrsApprovedAtDate(ors.validFrom, data[FIELDS.DATE_OF_EXPORT])) {
        return {
          outcome: ROW_OUTCOME.EXCLUDED,
          reasons: [{ code: CLASSIFICATION_REASON.ORS_NOT_APPROVED }]
        }
      }
    }

    if (
      data[FIELDS.WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE] === YES_NO_VALUES.YES
    ) {
      return {
        outcome: ROW_OUTCOME.EXCLUDED,
        reasons: [{ code: CLASSIFICATION_REASON.PRN_ISSUED }]
      }
    }

    const interimSite =
      data[FIELDS.DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE] === YES_NO_VALUES.YES

    return {
      outcome: ROW_OUTCOME.INCLUDED,
      reasons: [],
      transactionAmount: roundToTwoDecimalPlaces(
        interimSite
          ? data[FIELDS.TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR]
          : data[FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED]
      )
    }
  }
}

/** @import {CompleteConditionMet} from '#domain/summary-logs/linked-row.js' */
/** @import {Year} from '#common/helpers/dates/year.js' */

/**
 * @param {Record<string, unknown>} row
 * @param {Year} year
 * @returns {readonly CompleteConditionMet<ReceivedLoadsField>[]}
 */
const completeConditionsMetBy = (row, year) => [
  ...(isDateNoLaterThan(row[FIELDS.DATE_RECEIVED_BY_OSR], year)
    ? [
        {
          condition: COMPLETE_CONDITION.RECEIVED_BY_OSR,
          reportedOn: FIELDS.DATE_RECEIVED_BY_OSR
        }
      ]
    : []),
  ...(isDateNoLaterThan(
    row[FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED],
    year
  ) &&
  (isAnswered(row[FIELDS.WAS_THE_WASTE_REFUSED]) ||
    isAnswered(row[FIELDS.WAS_THE_WASTE_STOPPED]))
    ? [
        {
          condition: COMPLETE_CONDITION.REPATRIATED,
          reportedOn: FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED
        }
      ]
    : [])
]

const CALCULATED_COLUMNS = Object.freeze([
  FIELDS.NET_WEIGHT,
  FIELDS.TONNAGE_RECEIVED_FOR_EXPORT
])

export const RECEIVED_LOADS_FOR_EXPORT_2027 = {
  ...RECEIVED_LOADS_FOR_EXPORT,
  linking: {
    previousYearRowIdField: RECEIVED_LOADS_FIELDS_2027.PREVIOUS_YEAR_ROW_ID,
    previousYearTable: RECEIVED_LOADS_FOR_EXPORT,
    suppliableOnLinkedRow: [
      // The whole export group, not only the date of export: a load received
      // for export in one year can be exported in the next.
      FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
      FIELDS.DATE_OF_EXPORT,
      FIELDS.BASEL_EXPORT_CODE,
      FIELDS.CUSTOMS_CODES,
      FIELDS.CONTAINER_NUMBER,
      FIELDS.DATE_RECEIVED_BY_OSR,
      FIELDS.OSR_ID,
      FIELDS.DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE,
      FIELDS.INTERIM_SITE_ID,
      FIELDS.TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR,
      FIELDS.EXPORT_CONTROLS,
      RECEIVED_LOADS_FIELDS_2027.EXIT_PORT,
      RECEIVED_LOADS_FIELDS_2027.DWT_EXPORT_ID,
      FIELDS.WAS_THE_WASTE_REFUSED,
      FIELDS.WAS_THE_WASTE_STOPPED,
      FIELDS.DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED,
      FIELDS.OSR_NAME,
      FIELDS.OSR_COUNTRY,
      FIELDS.TONNAGE_RECEIVED_BY_OSR,
      FIELDS.BILL_OF_LANDING_REFERENCE_NUMBER,
      FIELDS.CUSTOMS_DECLARATION_NUMBER,
      FIELDS.YOUR_REFERENCE,
      FIELDS.WEIGHBRIDGE_TICKET,
      FIELDS.WASTE_TRANSFER_NOTE,
      FIELDS.LOADING_SITE_NAME,
      FIELDS.LOADING_SITE_ADDRESS,
      FIELDS.LOADING_SITE_POSTCODE,
      FIELDS.LOADING_SITE_EMAIL,
      FIELDS.LOADING_SITE_PHONE_NUMBER,
      FIELDS.CARRIER_NAME,
      FIELDS.CBD,
      FIELDS.CARRIER_VEHICLE_REGISTRATION_NUMBER,
      // A receipt column, but the 2026 template has no column for it
      RECEIVED_LOADS_FIELDS_2027.DWT_SUPPLY_ID
    ],
    mayDifferBeforeCorrectionDeadline: CALCULATED_COLUMNS,
    answeredLaterOnLinkedRow: ANSWERED_LATER_ON_LINKED_ROW,
    dateOfExportField: FIELDS.DATE_OF_EXPORT,
    prefilledOnLinkedRow: {
      [FIELDS.WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE]: YES_NO_VALUES.NO
    },
    exported: {
      tonnageField: FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
      dateField: FIELDS.DATE_OF_EXPORT
    },
    receivedOverseas: {
      dateField: FIELDS.DATE_RECEIVED_BY_OSR,
      refusedField: FIELDS.WAS_THE_WASTE_REFUSED
    },
    completeConditionsMetBy,
    requiredOnPreviousYearRow: [
      { require: RECEIPT_COLUMNS },
      {
        whenAnyOf: [FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED],
        require: [FIELDS.DATE_OF_EXPORT, FIELDS.BASEL_EXPORT_CODE]
      },
      {
        whenAnyOf: [FIELDS.DATE_OF_EXPORT],
        require: [
          FIELDS.TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED,
          FIELDS.BASEL_EXPORT_CODE,
          FIELDS.OSR_ID
        ]
      }
    ],
    // Reported by the receipt date, which a linked row takes from the previous year
    belongsOnPreviousYearRow: SUPPLIER_FIELDS
  },
  requiredHeaders: [
    ...RECEIVED_LOADS_FOR_EXPORT.requiredHeaders,
    ...Object.values(RECEIVED_LOADS_FIELDS_2027)
  ],
  validationSchema: RECEIVED_LOADS_FOR_EXPORT.validationSchema.keys({
    [RECEIVED_LOADS_FIELDS_2027.PREVIOUS_YEAR_ROW_ID]: createRowIdSchema(
      ROW_ID_MINIMUMS.RECEIVED_LOADS_FOR_EXPORT
    ).optional(),
    [RECEIVED_LOADS_FIELDS_2027.EXIT_PORT]: createFreeTextFieldSchema(),
    [RECEIVED_LOADS_FIELDS_2027.DWT_EXPORT_ID]: createFreeTextFieldSchema(),
    [RECEIVED_LOADS_FIELDS_2027.DWT_SUPPLY_ID]: createFreeTextFieldSchema(),
    [FIELDS.DESCRIPTION_WASTE]: createEnumFieldSchema(
      WASTE_DESCRIPTIONS_2027,
      MESSAGES.MUST_BE_VALID_WASTE_DESCRIPTION
    ),
    [FIELDS.CUSTOMS_CODES]: createCharacterLimitSchema(
      CHARACTER_LIMIT.CUSTOMS_CODE,
      createFreeTextFieldSchema()
    ),
    [FIELDS.CONTAINER_NUMBER]: createCharacterLimitSchema(
      CHARACTER_LIMIT.REFERENCE,
      createFreeTextFieldSchema()
    ),
    ...characterLimitSchemas({
      [FIELDS.YOUR_REFERENCE]: CHARACTER_LIMIT.REFERENCE,
      [FIELDS.WEIGHBRIDGE_TICKET]: CHARACTER_LIMIT.REFERENCE,
      [FIELDS.WASTE_TRANSFER_NOTE]: CHARACTER_LIMIT.REFERENCE,
      [FIELDS.CARRIER_VEHICLE_REGISTRATION_NUMBER]:
        CHARACTER_LIMIT.VEHICLE_REGISTRATION,
      [FIELDS.BILL_OF_LANDING_REFERENCE_NUMBER]: CHARACTER_LIMIT.REFERENCE,
      [FIELDS.CUSTOMS_DECLARATION_NUMBER]:
        CHARACTER_LIMIT.CUSTOMS_DECLARATION_NUMBER
    })
  })
}
