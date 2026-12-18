import Joi from 'joi'

export const summaryLogsYearCreatePayloadSchema = Joi.object({
  redirectUrl: Joi.string().required()
})
  .label('SummaryLogsYearCreatePayload')
  .messages({
    'any.required': '{#label} is required'
  })

export const summaryLogsYearCreateResponseSchema = Joi.object({
  summaryLogId: Joi.string().required(),
  uploadId: Joi.string().required(),
  uploadUrl: Joi.string().required(),
  statusUrl: Joi.string().required()
}).label('SummaryLogUploadInitiated')
