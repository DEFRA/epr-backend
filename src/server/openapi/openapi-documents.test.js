import { format } from 'prettier'

import { createTestServer } from '#test/create-test-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import { documentFor } from './split-by-audience.js'

/**
 * The committed OpenAPI documents at the repo root are generated from the
 * routes. This test fails when they are stale; `npm run openapi` rewrites them.
 */

const EXTERNAL_STRATEGY = 'api-gateway-client'

/** @type {Record<string, import('./split-by-audience.js').OpenApiDocument>} */
let documents

setupAuthContext()

beforeAll(async () => {
  const server = await createTestServer({
    config: {
      isSwaggerEnabled: true,
      featureFlags: { devEndpoints: false, prnAdminCancellation: true }
    }
  })

  const response = await server.inject({ method: 'GET', url: '/openapi.json' })
  if (response.statusCode !== 200) {
    throw new Error(
      `hapi-swagger could not build the document: ${response.payload}`
    )
  }
  const { servers: _requestHost, ...everything } = JSON.parse(response.payload)

  // hapi-swagger refers to, but never defines, the model it uses for a
  // payload validated by a function rather than a Joi schema
  everything.components.schemas['Hidden Model'] = { type: 'object' }

  const routes = /** @type {import('@hapi/hapi').Server} */ (
    /** @type {unknown} */ (server)
  ).table()
  const external = new Set(
    routes
      .filter((route) =>
        route.settings.auth?.strategies?.includes(EXTERNAL_STRATEGY)
      )
      .map((route) => `${route.method} ${route.path}`)
  )
  const isExternal = (method, path) => external.has(`${method} ${path}`)

  documents = {
    'openapi.json': documentFor(everything, {
      title: 'pEPR backend API',
      isFor: (method, path) => !isExternal(method, path)
    }),
    'openapi-external.json': documentFor(everything, {
      title: 'Manage PRNs API',
      isFor: isExternal
    })
  }
})

describe('committed OpenAPI documents', () => {
  it.each(['openapi.json', 'openapi-external.json'])(
    '%s matches the routes',
    async (file) => {
      const json = await format(JSON.stringify(documents[file]), {
        parser: 'json'
      })

      await expect(json).toMatchFileSnapshot(`../../../${file}`)
    }
  )
})
