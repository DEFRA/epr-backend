import Joi from 'joi'
import { StatusCodes } from 'http-status-codes'
import { logResponseViolation } from '#common/helpers/log-response-violation.js'
import { noAuth } from '#openapi/index.js'

const healthResponseSchema = Joi.object({
  message: Joi.string().required()
}).label('Health')

const health = {
  method: 'GET',
  path: '/health',
  options: {
    auth: false,
    tags: ['api'],
    plugins: { 'hapi-swagger': { security: noAuth } },
    response: {
      status: { [StatusCodes.OK]: healthResponseSchema },
      failAction: logResponseViolation
    }
  },
  handler: (_request, h) => h.response({ message: 'success' })
}

export { health }
