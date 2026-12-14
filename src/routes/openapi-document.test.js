import { format } from 'prettier'

import { createTestServer } from '#test/create-test-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

/**
 * openapi/v1.json is generated from the routes. This test fails when it is
 * stale; `npm run openapi` rewrites it.
 */
describe('committed OpenAPI document', () => {
  setupAuthContext()

  it('openapi/v1.json matches the routes', async () => {
    const server = await createTestServer({
      config: {
        isSwaggerEnabled: true,
        featureFlags: { devEndpoints: false, prnAdminCancellation: true }
      }
    })

    const response = await server.inject({
      method: 'GET',
      url: '/openapi.json'
    })
    expect(response.statusCode).toBe(200)

    const { servers: _requestHost, ...document } = JSON.parse(response.payload)

    // hapi-swagger refers to, but never defines, the model it uses for a
    // payload validated by a function rather than a Joi schema
    document.components.schemas['Hidden Model'] = { type: 'object' }

    const json = await format(JSON.stringify(document), { parser: 'json' })

    await expect(json).toMatchFileSnapshot('../../openapi/v1.json')
  })
})
