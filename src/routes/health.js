import Joi from 'joi'
import { validatedResponse } from '#common/helpers/response-validation.js'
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
    response: validatedResponse(healthResponseSchema)
  },
  handler: (_request, h) => h.response({ message: 'success' })
}

export { health }
