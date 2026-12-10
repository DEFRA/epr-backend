import Joi from 'joi'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { processOrsImport } from '../../application/process-import.js'
import {
  ORS_IMPORT_COMMAND,
  ORS_IMPORT_STATUS
} from '../../domain/import-status.js'
import { orsImportMetrics } from '../../metrics/ors-imports.js'
import { SYSTEM_USER } from '#root/auditing/helpers.js'

/** @import {TypedLogger} from '#common/helpers/logging/logger.js' */
/** @import {UploadsRepository} from '#domain/uploads/repository/port.js' */
/** @import {OrsImportFile, OrsImportsRepository} from '../repository/port.js' */
/** @import {OverseasSitesRepository} from '../../repository/port.js' */
/** @import { OrganisationAdministrationRepository } from '#repositories/organisations/administration-port.js' */
/** @import {SystemLogsRepository, SystemLogHumanActor} from '#system-logs/index.js' */
/** @import {CommandHandler} from '#server/queue-consumer/consumer.js' */

const userSchema = Joi.object({
  id: Joi.string().required(),
  email: Joi.string().required(),
  scope: Joi.array().items(Joi.string()).required(),
  role: Joi.string().allow(null).required()
})

const fileSchema = Joi.object({
  fileId: Joi.string().required(),
  fileName: Joi.string().required(),
  s3Uri: Joi.string().required()
})

/**
 * @typedef {object} OrsImportHandlerDeps
 * @property {TypedLogger} logger
 * @property {OrsImportsRepository} orsImportsRepository
 * @property {UploadsRepository} uploadsRepository
 * @property {OverseasSitesRepository} overseasSitesRepository
 * @property {OrganisationAdministrationRepository} organisationAdministrationRepository
 * @property {SystemLogsRepository} systemLogsRepository
 */

/**
 * @typedef {object} OrsImportPayload
 * @property {string} importId
 * @property {OrsImportFile[]} files
 * @property {SystemLogHumanActor} [user]
 */

/** @type {CommandHandler} */
export const importOverseasSitesHandler = {
  command: ORS_IMPORT_COMMAND.IMPORT_OVERSEAS_SITES,
  payloadSchema: Joi.object({
    importId: Joi.string().required(),
    files: Joi.array().items(fileSchema).min(1).required(),
    user: userSchema.optional()
  }),
  execute: async (
    /** @type {OrsImportPayload} */ payload,
    /** @type {OrsImportHandlerDeps} */ deps
  ) => {
    await processOrsImport(payload.importId, payload.files, {
      orsImportsRepository: deps.orsImportsRepository,
      uploadsRepository: deps.uploadsRepository,
      overseasSitesRepository: deps.overseasSitesRepository,
      organisationAdministrationRepository:
        deps.organisationAdministrationRepository,
      systemLogsRepository: deps.systemLogsRepository,
      logger: deps.logger,
      orsImportMetrics,
      user: payload.user ?? SYSTEM_USER
    })
  },
  onFailure: async (
    /** @type {OrsImportPayload} */ payload,
    /** @type {OrsImportHandlerDeps} */ deps
  ) => {
    try {
      const updated = await deps.orsImportsRepository.updateStatus(
        payload.importId,
        ORS_IMPORT_STATUS.FAILED
      )
      if (updated) {
        await orsImportMetrics.recordStatusTransition({
          status: ORS_IMPORT_STATUS.FAILED
        })
      } else {
        deps.logger.info({
          message: `ORS import ${payload.importId} is already in a terminal status; not marking as failed`,
          event: {
            category: LOGGING_EVENT_CATEGORIES.SERVER,
            action: LOGGING_EVENT_ACTIONS.PROCESS_SUCCESS
          }
        })
      }
    } catch (err) {
      deps.logger.error({
        err,
        message: `Failed to mark ORS import ${payload.importId} as failed`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
        }
      })
    }
  },
  describe: (/** @type {OrsImportPayload} */ payload) =>
    `importId=${payload.importId}`
}

/** @type {CommandHandler[]} */
export const orsImportCommandHandlers = [importOverseasSitesHandler]
