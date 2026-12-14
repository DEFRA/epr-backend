/**
 * Forms submission data
 *
 * Holds the organisation, registration and accreditation submissions made
 * through the Defra forms, and migrates them into organisations. Its README
 * names the module's entry points.
 *
 * @module forms-submission-data
 */

export {
  getRegAccKey,
  isAccreditationForRegistration
} from './submission-keys.js'

/** @typedef {import('./file-uploads/port.js').FormsFileUploadsRepository} FormsFileUploadsRepository */
/** @typedef {import('./repository/port.js').FormSubmissionsRepository} FormSubmissionsRepository */
