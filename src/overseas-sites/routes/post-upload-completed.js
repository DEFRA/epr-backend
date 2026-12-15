import Boom from '@hapi/boom'
import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'

import {
  formatS3Info,
  isInUploadLocation,
  orsImportUploadPath,
  UPLOAD_FILE_STATUS
} from '#domain/uploads/upload-locations.js'
import { ORS_IMPORT_STATUS } from '#overseas-sites/domain/import-status.js'
import { STRATEGY_NAME as UPLOAD_CALLBACK } from '#plugins/auth/upload-callback-auth-plugin.js'

import { orsUploadCompletedPayloadSchema } from './post-upload-completed.schema.js'
import { uploadCallbackAuth } from '#openapi/index.js'
import { acceptedWithNoBodyResponse } from '#common/helpers/documented-responses.js'

/** @import { HapiRequest, HapiResponseToolkit } from '#common/hapi-types.js' */
/** @import { OrsImportsRepository } from '#overseas-sites/imports/repository/port.js' */
/** @import { OrsImportsCommandExecutor } from '#overseas-sites/imports/worker/port.js' */

/**
 * @typedef {{
 *   errorMessage?: string,
 *   fileId: string,
 *   fileStatus: string,
 *   filename: string,
 *   hasError?: boolean,
 *   s3Bucket?: string,
 *   s3Key?: string
 * }} OrsUploadFile
 */

/**
 * @typedef {{ form: { orsUpload: OrsUploadFile | OrsUploadFile[] } }} OrsUploadCompletedPayload
 */

/**
 * @param {OrsUploadFile|OrsUploadFile[]} fileOrFiles
 * @returns {OrsUploadFile[]}
 */
const normaliseToArray = (fileOrFiles) =>
  Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles]

/**
 * @param {OrsUploadFile} upload
 * @returns {{ fileId: string, fileName: string, s3Uri: string }}
 */
const toFileRecord = (upload) => ({
  fileId: upload.fileId,
  fileName: upload.filename,
  s3Uri: `s3://${upload.s3Bucket}/${upload.s3Key}`
})

/**
 * @param {OrsUploadFile} upload
 * @param {string} orsBucket
 * @param {string} importId
 * @returns {boolean}
 */
const isUploadedForImport = (upload, orsBucket, importId) =>
  isInUploadLocation(upload, {
    bucket: orsBucket,
    path: orsImportUploadPath(importId)
  })

/**
 * @param {OrsUploadFile[]} uploads
 * @returns {boolean}
 */
const hasCompletedFiles = (uploads) =>
  uploads.some((u) => u.fileStatus === UPLOAD_FILE_STATUS.COMPLETE)

const OUT_OF_LOCATION_MESSAGE =
  'Upload is not in the upload location for this import'

/**
 * Marks the import failed and refuses the callback, because an upload is not
 * where this import's uploads go.
 *
 * @param {HapiRequest & {
 *   orsImportsRepository: OrsImportsRepository,
 *   params: { id: string }
 * }} request
 * @param {OrsUploadFile[]} outOfLocation
 * @returns {Promise<never>}
 */
const failOutOfLocation = async (request, outOfLocation) => {
  const { orsImportsRepository, logger } = request
  const { id } = request.params

  logger.error({
    message: `${OUT_OF_LOCATION_MESSAGE}: importId=${id}${outOfLocation.map(formatS3Info).join('')}`,
    event: {
      category: LOGGING_EVENT_CATEGORIES.SERVER,
      action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE,
      reference: id
    }
  })
  await orsImportsRepository.updateStatus(id, ORS_IMPORT_STATUS.FAILED)
  throw Boom.badData(OUT_OF_LOCATION_MESSAGE)
}

export const orsUploadCompletedPath =
  '/v1/overseas-sites/imports/{id}/upload-completed'

const orsUploadCompletedOptions = {
  auth: { strategies: [UPLOAD_CALLBACK] },
  tags: ['api'],
  plugins: {
    'hapi-swagger': {
      security: uploadCallbackAuth,
      responses: acceptedWithNoBodyResponse
    }
  },
  validate: {
    payload: orsUploadCompletedPayloadSchema
  }
}

/**
 * The route the CDP uploader calls once an ORS spreadsheet has uploaded.
 *
 * @param {{ orsBucket: string }} options - the bucket ORS spreadsheets upload to
 */
export const orsUploadCompleted = ({ orsBucket }) => ({
  method: 'POST',
  path: orsUploadCompletedPath,
  options: orsUploadCompletedOptions,
  /**
   * @param {HapiRequest<OrsUploadCompletedPayload> & {
   *   orsImportsRepository: OrsImportsRepository,
   *   orsImportsWorker: OrsImportsCommandExecutor,
   *   params: { id: string }
   * }} request
   * @param {HapiResponseToolkit} h
   */
  handler: async (request, h) => {
    const { orsImportsRepository, orsImportsWorker, payload, params, logger } =
      request
    const { id } = params

    try {
      const existing = await orsImportsRepository.findById(id)

      if (!existing) {
        throw Boom.notFound(`ORS import ${id} not found`)
      }

      const uploads = normaliseToArray(payload.form.orsUpload)

      const outOfLocation = uploads.filter(
        (upload) => !isUploadedForImport(upload, orsBucket, id)
      )

      if (outOfLocation.length > 0) {
        await failOutOfLocation(request, outOfLocation)
      }

      const completedFiles = uploads
        .filter((u) => u.fileStatus === UPLOAD_FILE_STATUS.COMPLETE)
        .map(toFileRecord)

      if (completedFiles.length > 0) {
        await orsImportsRepository.addFiles(id, completedFiles)
      }

      if (hasCompletedFiles(uploads)) {
        await orsImportsWorker.importOverseasSites(id, existing.createdBy)
      } else {
        await orsImportsRepository.updateStatus(id, ORS_IMPORT_STATUS.FAILED)
      }

      const fileCount = uploads.length
      const completedCount = completedFiles.length

      logger.info({
        message: `ORS upload completed: importId=${id}, files=${fileCount}, completed=${completedCount}`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
          reference: id
        }
      })

      return h.response().code(StatusCodes.ACCEPTED)
    } catch (error) {
      if (error.isBoom) {
        throw error
      }

      logger.error({
        err: error,
        message: `Failure on ${orsUploadCompletedPath}`,
        event: {
          category: LOGGING_EVENT_CATEGORIES.SERVER,
          action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
        },
        http: {
          response: {
            status_code: StatusCodes.INTERNAL_SERVER_ERROR
          }
        }
      })

      throw Boom.badImplementation(`Failure on ${orsUploadCompletedPath}`)
    }
  }
})
