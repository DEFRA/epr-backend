/** @import {TypedLogger} from '#common/helpers/logging/logger.js' */
/** @import {SummaryLog} from '#domain/summary-logs/model.js' */
/** @import {AccreditationNumber, OrganisationNumber, RegistrationNumber} from '#domain/organisations/numbers.js' */
/** @import {SummaryLogKey} from '#domain/summary-logs/numbers.js' */
/** @import {SummaryLogFileId, SummaryLogId} from '#domain/summary-logs/ids.js' */
/** @import {Year} from '#common/helpers/dates/year.js' */

/**
 * A summary log document as the collection may hold it, before it is read
 * into one of the shapes the domain declares. Older ones hold database ids.
 *
 * @typedef {Omit<SummaryLog, 'accreditationNumber'> & {
 *   organisationId?: string,
 *   registrationId?: string,
 *   accreditationId?: string | null,
 *   accreditationNumber?: AccreditationNumber | null
 * }} StoredSummaryLog
 */

/**
 * @typedef {Object} SummaryLogVersion
 * @property {number} version
 * @property {SummaryLog} summaryLog
 */

/**
 * @typedef {Object} SummaryLogWithId
 * @property {SummaryLogId} id
 * @property {number} version
 * @property {SummaryLog} summaryLog
 */

/**
 * @typedef {
 *   | { success: false }
 *   | { success: true, summaryLog: SummaryLog, version: number }
 * } TransitionResult
 */

/**
 * @typedef {Object} SummaryLogStats
 * @property {OrganisationNumber} organisationNumber
 * @property {RegistrationNumber} registrationNumber
 * @property {Date|null} lastSuccessful - Date of last submitted log
 * @property {Date|null} lastFailed - Date of last failed log
 * @property {number} successfulCount - Count of submitted logs
 * @property {number} failedCount - Count of failed logs
 */

/**
 * A summary log named by its organisation and registration numbers.
 *
 * @typedef {SummaryLog & {
 *   organisationNumber: OrganisationNumber,
 *   registrationNumber: RegistrationNumber
 * }} KeyedSummaryLog
 */

/**
 * @typedef {Object} KeyedSummaryLogWithId
 * @property {SummaryLogId} id
 * @property {number} version
 * @property {KeyedSummaryLog} summaryLog
 */

/**
 * A submitted summary log, which always holds when it was submitted.
 *
 * @typedef {KeyedSummaryLog & { submittedAt: string }} KeyedSubmittedSummaryLog
 */

/**
 * @typedef {Object} KeyedSubmittedSummaryLogWithId
 * @property {SummaryLogId} id
 * @property {number} version
 * @property {KeyedSubmittedSummaryLog} summaryLog
 */

/**
 * @typedef {Object} DownloadUrlResult
 * @property {string} url - The download URL
 * @property {string} expiresAt - ISO 8601 timestamp when the URL expires
 * @property {AccreditationNumber | null} accreditationNumber - The summary log's accreditation, null when it is registered-only
 */

/**
 * @typedef {Object} SummaryLogsRepository
 * @property {(id: SummaryLogId, summaryLog: SummaryLog) => Promise<number>} insert - Writes a new summary log and returns the version written. Throws 409 when one with this id exists
 * @property {(id: SummaryLogId, version: number, summaryLog: Partial<SummaryLog>) => Promise<SummaryLogVersion>} update - Writes the summary log at `version` and returns it as written, with its new version. Throws 404 when it does not exist and 409 when it is at another version
 * @property {{ (id: SummaryLogId): Promise<SummaryLogVersion|null>, (id: SummaryLogId, minimumVersion: number): Promise<SummaryLogVersion> }} findById - With `minimumVersion`, waits for that version to be readable, and throws 500 if it never is
 * @property {(fileId: SummaryLogFileId) => Promise<SummaryLogVersion|null>} findByFileId - The summary log holding the uploaded file, whose id is the one the waste balance ledger records
 * @property {(key: SummaryLogKey) => Promise<KeyedSubmittedSummaryLogWithId|null>} findLatestSubmitted - The latest submitted, in the key's year when it names one
 * @property {(key: SummaryLogKey) => Promise<KeyedSummaryLogWithId[]>} findAll - Submitted and failed summary logs, newest upload first
 * @property {(year: Year) => Promise<SummaryLogStats[]>} findAllSummaryLogStatsByRegistration - Upload stats for the summary logs of one year
 * @property {(logId: SummaryLogId) => Promise<TransitionResult>} transitionToSubmittingExclusive
 * @property {(summaryLogId: SummaryLogId, registrationNumber?: RegistrationNumber) => Promise<DownloadUrlResult>} getDownloadUrl
 * @property {(fileId: SummaryLogFileId, registrationNumber?: RegistrationNumber) => Promise<DownloadUrlResult>} getDownloadUrlByFileId
 */

/**
 * @typedef {(logger: TypedLogger) => SummaryLogsRepository} SummaryLogsRepositoryFactory
 */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
