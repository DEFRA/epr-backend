/** @import {SummaryLogId} from '#summary-logs/domain/ids.js' */
import Joi from 'joi'

import { SUMMARY_LOG_COMMAND } from '#summary-logs/domain/status.js'
import {
  markAsValidationFailed,
  markAsSubmissionFailed
} from '#summary-logs/application/mark-as-failed.js'
import { createSummaryLogsValidator } from '#summary-logs/application/validate.js'
import { submitSummaryLog } from '#summary-logs/application/submit.js'

/**
 * @import { SubmitUser } from '#summary-logs/domain/worker/port.js'
 * @import { OnSummaryLogUploaded } from '#reports/application/summary-log-events.js'
 */

/** @typedef {import('#common/helpers/logging/logger.js').TypedLogger} TypedLogger */
/** @typedef {import('#summary-logs/repository/port.js').SummaryLogsRepository} SummaryLogsRepository */
/** @typedef {import('#waste-records/index.js').SummaryLogRowStatesRepository} SummaryLogRowStatesRepository */
/** @typedef {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} WasteBalanceLedgerRepository */
/** @typedef {ReturnType<typeof import('#waste-balances/application/waste-balance-service.js').createWasteBalanceService>} WasteBalanceService */
/** @typedef {import('#summary-logs/domain/extractor/port.js').SummaryLogExtractor} SummaryLogExtractor */
/** @typedef {import('#reports/domain/period-key.js').PeriodRef} PeriodRef */
/** @typedef {import('#reports/application/report-service.js').ReportsService} ReportsService */

/**
 * @typedef {object} SummaryLogHandlerDeps
 * @property {TypedLogger} logger
 * @property {SummaryLogsRepository} summaryLogsRepository
 * @property {import('#organisation-read-model/index.js').OrganisationReadRepository} organisationReadRepository
 * @property {SummaryLogRowStatesRepository} summaryLogRowStatesRepository
 * @property {WasteBalanceLedgerRepository} ledgerRepository
 * @property {WasteBalanceService} wasteBalanceService
 * @property {ReportsService} reportsService
 * @property {SummaryLogExtractor} summaryLogExtractor
 * @property {OnSummaryLogUploaded} onSummaryLogUploaded
 */

/**
 * @typedef {object} ValidateCommandPayload
 * @property {SummaryLogId} summaryLogId
 * @property {number} version The version the summary log is read at
 */

/**
 * @typedef {object} SubmitCommandPayload
 * @property {SummaryLogId} summaryLogId
 * @property {number} version The version the summary log is read at
 * @property {SubmitUser} user
 */

const versionSchema = Joi.number().integer().min(1).required()

const userSchema = Joi.object({
  id: Joi.string().required(),
  name: Joi.string(),
  email: Joi.string().required(),
  scope: Joi.array().items(Joi.string()).required(),
  role: Joi.string().allow(null).required()
})

/** @import { CommandHandler } from '#server/queue-consumer/consumer.js' */
/** @import { SummaryLogVersion } from '#summary-logs/repository/port.js' */

/** @type {CommandHandler<SummaryLogVersion>} */
export const validateSummaryLogCommand = {
  command: SUMMARY_LOG_COMMAND.VALIDATE,
  payloadSchema: Joi.object({
    summaryLogId: Joi.string().required(),
    version: versionSchema
  }),
  execute: async (
    /** @type {ValidateCommandPayload} */ payload,
    /** @type {SummaryLogHandlerDeps} */ deps
  ) => {
    const {
      logger,
      summaryLogsRepository,
      organisationReadRepository,
      summaryLogRowStatesRepository,
      ledgerRepository,
      reportsService,
      summaryLogExtractor
    } = deps

    const validateSummaryLog = createSummaryLogsValidator({
      logger,
      summaryLogsRepository,
      organisationReadRepository,
      summaryLogRowStatesRepository,
      ledgerRepository,
      reportsService,
      summaryLogExtractor
    })

    return validateSummaryLog(payload.summaryLogId, payload.version)
  },
  onFailure: async (
    /** @type {ValidateCommandPayload} */ payload,
    /** @type {SummaryLogHandlerDeps} */ deps
  ) => {
    await markAsValidationFailed(
      payload.summaryLogId,
      payload.version,
      deps.summaryLogsRepository,
      deps.logger
    )
  },
  describe: (/** @type {ValidateCommandPayload} */ payload) =>
    `summaryLogId=${payload.summaryLogId}`
}

/** @type {CommandHandler<SummaryLogVersion>} */
export const submitSummaryLogCommand = {
  command: SUMMARY_LOG_COMMAND.SUBMIT,
  payloadSchema: Joi.object({
    summaryLogId: Joi.string().required(),
    version: versionSchema,
    user: userSchema.required()
  }),
  execute: async (
    /** @type {SubmitCommandPayload} */ payload,
    /** @type {SummaryLogHandlerDeps} */ deps
  ) => {
    return submitSummaryLog(payload.summaryLogId, payload.version, {
      ...deps,
      user: payload.user
    })
  },
  onFailure: async (
    /** @type {SubmitCommandPayload} */ payload,
    /** @type {SummaryLogHandlerDeps} */ deps
  ) => {
    await markAsSubmissionFailed(
      payload.summaryLogId,
      payload.version,
      deps.summaryLogsRepository,
      deps.logger
    )
  },
  describe: (/** @type {SubmitCommandPayload} */ payload) =>
    `summaryLogId=${payload.summaryLogId}`
}

/** @type {CommandHandler[]} */
export const summaryLogCommandHandlers = [
  validateSummaryLogCommand,
  submitSummaryLogCommand
]
