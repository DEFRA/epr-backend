import { readFileSync } from 'node:fs'

import { createTestServer } from '#test/create-test-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import { OPENAPI_PATH } from './get.js'

describe(`GET ${OPENAPI_PATH}`, () => {
  setupAuthContext()

  it('serves the committed OpenAPI document without authentication', async () => {
    const server = await createTestServer()

    const response = await server.inject({ method: 'GET', url: OPENAPI_PATH })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toMatch(/^application\/json/)
    expect(response.payload).toBe(
      readFileSync('src/openapi/api-spec.json', 'utf8')
    )
  })
})
