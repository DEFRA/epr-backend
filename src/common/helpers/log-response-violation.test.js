import Hapi from '@hapi/hapi'
import Joi from 'joi'

import { LOGGING_EVENT_ACTIONS } from '#common/enums/event.js'

import { logResponseViolation } from './log-response-violation.js'

/** @import { Lifecycle } from '@hapi/hapi' */

const servedBody = { name: 'Acme', secret: 'not-for-logs' }

const startServer = async (schema) => {
  const warn = vi.fn()
  const server = Hapi.server()

  server.ext('onRequest', (request, h) => {
    Object.assign(request, { logger: { warn } })
    return h.continue
  })

  server.route({
    method: 'GET',
    path: '/things/{id}',
    options: {
      response: {
        schema,
        // Cast bridges HapiRequest (typed logger) to Hapi's plain Request signature.
        failAction: /** @type {Lifecycle.FailAction} */ (
          /** @type {unknown} */ (logResponseViolation)
        )
      }
    },
    handler: () => servedBody
  })

  await server.initialize()
  return { server, warn }
}

describe('logResponseViolation', () => {
  it('serves the handler response unchanged when it breaks the schema', async () => {
    const { server } = await startServer(
      Joi.object({ name: Joi.number() }).options({ stripUnknown: true })
    )

    const response = await server.inject('/things/1')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.payload)).toEqual(servedBody)
  })

  it('logs the route and the broken rules without the values', async () => {
    const { server, warn } = await startServer(
      Joi.object({ name: Joi.number(), secret: Joi.number() })
    )

    await server.inject('/things/1')

    expect(warn).toHaveBeenCalledWith({
      message: 'Response schema violation on GET /things/{id}',
      event: {
        category: 'server',
        action: LOGGING_EVENT_ACTIONS.RESPONSE_SCHEMA_VIOLATION,
        reason: 'name:number.base'
      }
    })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('not-for-logs')
  })

  it('logs nothing for a response that matches the schema', async () => {
    const { server, warn } = await startServer(
      Joi.object({ name: Joi.string(), secret: Joi.string() })
    )

    await server.inject('/things/1')

    expect(warn).not.toHaveBeenCalled()
  })
})
