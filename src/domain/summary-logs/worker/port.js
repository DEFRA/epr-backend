/** @import {SummaryLogId} from '#domain/summary-logs/ids.js' */

/**
 * @typedef {Object} SubmitUser
 * @property {string} id
 * @property {string} [name]
 * @property {string} email
 * @property {string[]} scope
 * @property {string | null} role
 */

/**
 * @typedef {Object} SummaryLogsCommandExecutor
 * @property {(summaryLogId: SummaryLogId, version: number) => Promise<void>} validate
 *   Queues validation of the summary log at `version`, the version of the
 *   write that made it ready to validate
 * @property {(summaryLogId: SummaryLogId, version: number, request: import('#common/hapi-types.js').AuthenticatedRequest) => Promise<void>} submit
 *   Queues submission of the summary log at `version`, the version of the
 *   write that moved it to submitting
 */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
