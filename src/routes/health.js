import Joi from 'joi'
import { loggedResponse } from '#common/helpers/log-response-violation.js'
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
    response: loggedResponse(healthResponseSchema)
  },
  handler: (_request, h) => h.response({ message: 'success' })
}

export { health }
