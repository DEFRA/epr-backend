export const CLASSIFICATION_REASON = Object.freeze({
  MISSING_REQUIRED_FIELD: 'MISSING_REQUIRED_FIELD',
  PRN_ISSUED: 'PRN_ISSUED',
  // A linked 2027 row takes its PRN column from its 2026 row, so the PRNs or
  // PERNs were issued on the 2026 row.
  PRN_ISSUED_ON_PREVIOUS_YEAR_ROW: 'PRN_ISSUED_ON_PREVIOUS_YEAR_ROW',
  OUTSIDE_ACCREDITATION_PERIOD: 'OUTSIDE_ACCREDITATION_PERIOD',
  PRODUCT_WEIGHT_NOT_ADDED: 'PRODUCT_WEIGHT_NOT_ADDED',
  ORS_NOT_APPROVED: 'ORS_NOT_APPROVED',
  ORS_NOT_FOUND: 'ORS_NOT_FOUND',
  WASTE_STOPPED: 'WASTE_STOPPED',
  WASTE_REFUSED: 'WASTE_REFUSED',
  // A template section whose rows never feed the waste balance by design (eg
  // Processed on a reprocessor input template, or Sent on for an exporter).
  // Distinguishes these by-design rows from rows that were evaluated and
  // excluded for a data reason, and from included zero-tonnage rows.
  TEMPLATE_SECTION_DOES_NOT_CONTRIBUTE_TO_WASTE_BALANCE:
    'TEMPLATE_SECTION_DOES_NOT_CONTRIBUTE_TO_WASTE_BALANCE'
})

/**
 * Sentinel indicating no overseas-sites resolution applies for this caller —
 * either because the processing type is not EXPORTER, or because the caller
 * is reusing classification logic for a purpose that does not require ORS
 * approval checks (e.g. date-range ignore detection).
 * @type {unique symbol}
 */
export const ORS_VALIDATION_DISABLED = Symbol('ORS_VALIDATION_DISABLED')
