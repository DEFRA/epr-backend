import { format } from 'prettier'

import { createTestServer } from '#test/create-test-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { getConfig } from '#root/config.js'

// Documents every route the code can serve, except dev endpoints (ADR 65)
const everyFeatureFlagOn = {
  ...Object.fromEntries(
    Object.keys(getConfig().get('featureFlags')).map((flag) => [flag, true])
  ),
  devEndpoints: false
}

/**
 * api-spec.json is generated from the routes. This test fails when it is
 * stale; `npm run openapi` rewrites it.
 */
describe('committed OpenAPI document', () => {
  setupAuthContext()

  /** @type {{ statusCode: number, payload: string }} */
  let response

  // Building the document takes several seconds, so it runs under the hook
  // timeout rather than the test timeout
  beforeAll(async () => {
    const server = await createTestServer({
      config: {
        isSwaggerEnabled: true,
        featureFlags: everyFeatureFlagOn
      }
    })

    response = await server.inject({ method: 'GET', url: '/openapi.json' })
  })

  it('api-spec.json matches the routes', async () => {
    expect(response.statusCode).toBe(200)

    const { servers: _requestHost, ...document } = JSON.parse(response.payload)

    const json = await format(JSON.stringify(document), { parser: 'json' })

    await expect(
      json,
      'api-spec.json is stale: run `npm run openapi`'
    ).toMatchFileSnapshot('./api-spec.json')
  })

  it('names every schema', () => {
    const { schemas } = JSON.parse(response.payload).components

    const generatedNames = Object.keys(schemas).filter((name) =>
      /^Model\d+$/.test(name)
    )

    expect(
      generatedNames,
      'give each Joi schema a `.label()`; hapi-swagger numbers the unlabelled ones'
    ).toStrictEqual([])
  })
})
