import Joi from 'joi'

import { loggedResponse } from '#common/helpers/log-response-violation.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import { createTestServer } from './create-test-server.js'

describe('createTestServer response schemas', () => {
  setupAuthContext()

  it('fails a request whose response breaks its schema', async () => {
    const server = await createTestServer()
    server.route({
      method: 'GET',
      path: '/test/broken-response',
      options: {
        auth: false,
        response: loggedResponse(Joi.object({ name: Joi.number() }))
      },
      handler: () => ({ name: 'not a number' })
    })

    const response = await server.inject('/test/broken-response')

    expect(response.statusCode).toBe(500)
    expect(server.loggerMocks.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ action: 'response_schema_violation' })
      })
    )
  })
})
