/**
 * Waste records
 *
 * Stores the state of each summary log row that an operator has submitted, and
 * reads it back as waste records. Its README names the module's entry points.
 *
 * @module waste-records
 */

export { WASTE_RECORD_TYPE } from './domain/model.js'
export { recordKey } from './domain/record-key.js'
export { wasteRecordTypeSchema } from './domain/waste-record-type-schema.js'
export { coerceTonnagesForStorage } from './application/coerce-tonnages-for-storage.js'
export {
  latestSubmittedSummaryLogRowStates,
  summaryLogRowStatesForLedger,
  wasteRecordStatesForHead,
  wasteRecordStatesInPeriodForHead
} from './application/read-summary-log-row-states.js'

/** @typedef {import('./domain/model.js').WasteRecord} WasteRecord */
/** @typedef {import('./domain/model.js').WasteRecordType} WasteRecordType */
/** @typedef {import('./application/read-summary-log-row-states.js').PreviousSubmission} PreviousSubmission */
/** @typedef {import('./application/read-summary-log-row-states.js').WasteRecordState} WasteRecordState */
/** @typedef {import('./repository/period-filter.js').PeriodFilter} PeriodFilter */
/** @typedef {import('./repository/port.js').SubmittedRowState} SubmittedRowState */
/** @typedef {import('./repository/port.js').SummaryLogRowStatesRepository} SummaryLogRowStatesRepository */
/** @typedef {import('./repository/port.js').FindRegistrationTonnages} FindRegistrationTonnages */
/** @typedef {import('./repository/port.js').RegistrationTonnage} RegistrationTonnage */
/** @typedef {import('./repository/port.js').TonnageQuery} TonnageQuery */
/** @typedef {import('./repository/schema.js').RowClassification} RowClassification */
/** @typedef {import('./repository/schema.js').RowStateLink} RowStateLink */
/** @typedef {import('./repository/schema.js').SummaryLogRowState} SummaryLogRowState */
/** @typedef {import('./repository/schema.js').SummaryLogRowStateEntry} SummaryLogRowStateEntry */
