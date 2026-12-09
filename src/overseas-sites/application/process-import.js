import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import {
  ORS_FILE_RESULT_STATUS,
  ORS_IMPORT_STATUS,
  isOrsImportStatusTerminal
} from '../domain/import-status.js'
import { PermanentError } from '#server/queue-consumer/permanent-error.js'
import { processImportFile } from './process-import-file.js'

/**
 * @import { TypedLogger } from '#common/hapi-types.js'
 * @import { UploadsRepository } from '#domain/uploads/repository/port.js'
 * @import { OrsImportFile, OrsImportsRepository } from '#overseas-sites/imports/repository/port.js'
 * @import { OrsImportMetrics } from '#overseas-sites/metrics/ors-imports.js'
 * @import { OverseasSitesRepository } from '#overseas-sites/repository/port.js'
 * @import { OrganisationAdministrationRepository } from '#repositories/organisations/administration-port.js'
 * @import { SystemLogsRepository, SystemLogHumanActor } from '#system-logs/index.js'
 * @import { ImportedSiteIds, OrsFileResult } from './process-import-file.js'
 */

/**
 * Processes an ORS import batch: fetches each file from S3, parses it,
 * creates overseas site records, and records per-file results.
 *
 * Per-file failure isolation: a failure on one file does not block others.
 *
 * @param {string} importId
 * @param {object} deps
 * @param {OrsImportsRepository} deps.orsImportsRepository
 * @param {UploadsRepository} deps.uploadsRepository
 * @param {OverseasSitesRepository} deps.overseasSitesRepository
 * @param {OrganisationAdministrationRepository} deps.organisationAdministrationRepository
 * @param {SystemLogsRepository} deps.systemLogsRepository
 * @param {TypedLogger} deps.logger
 * @param {OrsImportMetrics} deps.orsImportMetrics
 * @param {SystemLogHumanActor} deps.user
 */
export const processOrsImport = async (importId, deps) => {
  const {
    orsImportsRepository,
    uploadsRepository,
    overseasSitesRepository,
    organisationAdministrationRepository,
    systemLogsRepository,
    logger,
    orsImportMetrics,
    user
  } = deps

  const importDoc = await orsImportsRepository.findById(importId)
  if (!importDoc) {
    throw new PermanentError(`ORS import ${importId} not found`)
  }

  if (isOrsImportStatusTerminal(importDoc.status)) {
    logger.info({
      message: `ORS import ${importId} already in terminal status ${importDoc.status}; skipping duplicate command`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.PROCESS_SUCCESS
      }
    })
    return
  }

  await orsImportMetrics.timedImport(async () => {
    await orsImportsRepository.updateStatus(
      importId,
      ORS_IMPORT_STATUS.PROCESSING
    )
    await orsImportMetrics.recordStatusTransition({
      status: ORS_IMPORT_STATUS.PROCESSING
    })

    const results = []
    /** @type {ImportedSiteIds} */
    const importedSiteIds = new Map()
    for (let i = 0; i < importDoc.files.length; i++) {
      const file = importDoc.files[i]
      const result = await processFile(
        file,
        {
          uploadsRepository,
          overseasSitesRepository,
          organisationAdministrationRepository,
          systemLogsRepository,
          logger,
          user
        },
        importedSiteIds
      )

      await orsImportsRepository.recordFileResult(importId, i, result)
      await orsImportMetrics.recordFileResult({ status: result.status })
      await orsImportMetrics.recordSitesCreated(result.sitesCreated)
      results.push(result)
    }

    const allFailed =
      results.length > 0 &&
      results.every((r) => r.status === ORS_FILE_RESULT_STATUS.FAILURE)
    const finalStatus = allFailed
      ? ORS_IMPORT_STATUS.FAILED
      : ORS_IMPORT_STATUS.COMPLETED
    const updated = await orsImportsRepository.updateStatus(
      importId,
      finalStatus
    )
    if (updated) {
      await orsImportMetrics.recordStatusTransition({ status: finalStatus })
    } else {
      logger.info({
        message: `ORS import ${importId} final status write blocked; another worker has already reached a terminal status`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.PROCESS_SUCCESS
        }
      })
    }
  })
}

/**
 * @param {OrsImportFile} file
 * @param {object} deps
 * @param {UploadsRepository} deps.uploadsRepository
 * @param {OverseasSitesRepository} deps.overseasSitesRepository
 * @param {OrganisationAdministrationRepository} deps.organisationAdministrationRepository
 * @param {SystemLogsRepository} deps.systemLogsRepository
 * @param {TypedLogger} deps.logger
 * @param {SystemLogHumanActor} deps.user
 * @param {ImportedSiteIds} importedSiteIds
 * @returns {Promise<OrsFileResult>}
 */
const processFile = async (file, deps, importedSiteIds) => {
  const {
    uploadsRepository,
    overseasSitesRepository,
    organisationAdministrationRepository,
    systemLogsRepository,
    logger,
    user
  } = deps

  try {
    const buffer = await uploadsRepository.findByLocation(file.s3Uri)
    if (!buffer) {
      return {
        status: ORS_FILE_RESULT_STATUS.FAILURE,
        sitesCreated: 0,
        mappingsUpdated: 0,
        registrationNumber: null,
        errors: [
          {
            field: 'file',
            message: `File ${file.fileName} could not be retrieved from storage`
          }
        ]
      }
    }

    const result = await processImportFile(
      buffer,
      {
        overseasSitesRepository,
        organisationAdministrationRepository,
        systemLogsRepository,
        logger,
        user
      },
      importedSiteIds
    )

    try {
      await uploadsRepository.deleteByLocation(file.s3Uri)
    } catch (deleteErr) {
      logger.warn({
        message: `Failed to delete file ${file.fileName} from S3 after processing: ${deleteErr.message}`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
        }
      })
    }

    return result
  } catch (err) {
    const isUserDataValidationError =
      err.isBoom && err.output?.statusCode === StatusCodes.UNPROCESSABLE_ENTITY

    const logEntry = {
      err,
      message: isUserDataValidationError
        ? `Invalid ORS data in file ${file.fileName}: ${err.message}`
        : `Unexpected error processing file ${file.fileName}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.PROCESS_FAILURE
      }
    }

    if (isUserDataValidationError) {
      logger.warn(logEntry)
    } else {
      logger.error(logEntry)
    }

    return {
      status: ORS_FILE_RESULT_STATUS.FAILURE,
      sitesCreated: 0,
      mappingsUpdated: 0,
      registrationNumber: null,
      errors: [{ field: 'file', message: err.message }]
    }
  }
}
