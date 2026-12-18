import Joi from 'joi'

import { UPLOAD_STATUS } from '#summary-logs/domain/status.js'

/** @import {SummaryLogFileId} from '#summary-logs/domain/ids.js' */

/**
 * @typedef {Object} SummaryLogUpload
 * @property {SummaryLogFileId} fileId
 * @property {string} filename
 * @property {'complete' | 'rejected' | 'pending'} fileStatus
 * @property {string} [s3Bucket]
 * @property {string} [s3Key]
 * @property {boolean} [hasError]
 * @property {string} [errorMessage]
 */

export const uploadCompletedPayloadSchema = Joi.object({
  form: Joi.object({
    summaryLogUpload: Joi.object({
      fileId: Joi.string().required(),
      filename: Joi.string().required(),
      fileStatus: Joi.string()
        .valid(
          UPLOAD_STATUS.COMPLETE,
          UPLOAD_STATUS.REJECTED,
          UPLOAD_STATUS.PENDING
        )
        .required(),
      s3Bucket: Joi.string().when('fileStatus', {
        is: UPLOAD_STATUS.COMPLETE,
        then: Joi.required(),
        otherwise: Joi.optional()
      }),
      s3Key: Joi.string().when('fileStatus', {
        is: UPLOAD_STATUS.COMPLETE,
        then: Joi.required(),
        otherwise: Joi.optional()
      }),
      hasError: Joi.boolean().optional(),
      errorMessage: Joi.string().optional()
    })
      .required()
      .unknown(true)
  })
    .required()
    .unknown(true)
})
  .label('UploadCompletedPayload')
  .unknown(true)
  .messages({
    'any.required': '{#label} is required',
    'string.empty': '{#label} cannot be empty'
  })
