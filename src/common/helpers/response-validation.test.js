import Hapi from '@hapi/hapi'
import Joi from 'joi'

import { boomErrorLogger } from '#plugins/boom-error-logger.js'

import { validatedResponse } from './response-validation.js'

/** @import { ServerRegisterPluginObject } from '@hapi/hapi' */

const servedBody = { name: 'Acme', secret: 'not-for-logs' }

const startServer = async (schema) => {
  const error = vi.fn()
  const server = Hapi.server()

  server.ext('onRequest', (request, h) => {
    Object.assign(request, { logger: { error, warn: vi.fn() } })
    return h.continue
  })

  await server.register(
    /** @type {ServerRegisterPluginObject<void>} */ (
      /** @type {unknown} */ (boomErrorLogger)
    )
  )

  server.route({
    method: 'GET',
    path: '/things/{id}',
    options: { response: validatedResponse(schema) },
    handler: () => servedBody
  })

  await server.initialize()
  return { server, error }
}

describe('validatedResponse', () => {
  it('fails a response that breaks the schema with a 500, without the values', async () => {
    const { server } = await startServer(
      Joi.object({ name: Joi.number() }).options({ stripUnknown: true })
    )

    const response = await server.inject('/things/1')

    expect(response.statusCode).toBe(500)
    expect(response.payload).not.toContain('not-for-logs')
  })

  it('logs every broken rule as an error, not only the first, without the values', async () => {
    const { server, error } = await startServer(
      Joi.object({ name: Joi.number(), secret: Joi.number() })
    )

    await server.inject('/things/1')

    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Response schema violation on GET /things/{id}',
        event: expect.objectContaining({
          action: 'response_schema_violation',
          reason: 'name:number.base secret:number.base'
        })
      })
    )
    expect(JSON.stringify(error.mock.calls)).not.toContain('not-for-logs')
  })

  it('logs at most five broken rules', async () => {
    const fields = ['a', 'b', 'c', 'd', 'e', 'f']
    const { server, error } = await startServer(
      Joi.object(
        Object.fromEntries(fields.map((field) => [field, Joi.required()]))
      ).unknown()
    )

    await server.inject('/things/1')

    expect(error.mock.calls[0][0].event.reason).toBe(
      'a:any.required b:any.required c:any.required d:any.required e:any.required'
    )
  })

  it('serves a response that matches the schema and logs nothing', async () => {
    const { server, error } = await startServer(
      Joi.object({ name: Joi.string(), secret: Joi.string() })
    )

    const response = await server.inject('/things/1')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.payload)).toEqual(servedBody)
    expect(error).not.toHaveBeenCalled()
  })
})
