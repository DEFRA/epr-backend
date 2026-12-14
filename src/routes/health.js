import { noAuth } from '#openapi/index.js'

const health = {
  method: 'GET',
  path: '/health',
  options: {
    auth: false,
    tags: ['api'],
    plugins: { 'hapi-swagger': { security: noAuth } }
  },
  handler: (_request, h) => h.response({ message: 'success' })
}

export { health }
