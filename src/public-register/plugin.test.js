import Hapi from '@hapi/hapi'
import { describe, expect, it } from 'vitest'

import { publicRegisterRoutesPlugin } from './plugin.js'

const serverWithDefaultAuth = () => {
  const server = Hapi.server()
  server.auth.scheme('anyone', () => ({
    authenticate: (_request, h) => h.authenticated({ credentials: {} })
  }))
  server.auth.strategy('anyone', 'anyone')
  server.auth.default('anyone')
  return server
}

const routesPlugin = /** @type {import('@hapi/hapi').Plugin<void>} */ (
  /** @type {unknown} */ (publicRegisterRoutesPlugin)
)

const PROVIDERS = [
  'organisationReadRepository',
  'publicRegisterRepository',
  'reportsRepository',
  'systemLogsRepository'
]

describe('the public register routes plugin', () => {
  it('declares exactly these dependencies', () => {
    expect(publicRegisterRoutesPlugin.dependencies).toEqual(PROVIDERS)
  })

  it.for(PROVIDERS)('refuses to start without %s', async (missing) => {
    const server = serverWithDefaultAuth()
    for (const name of PROVIDERS.filter((provider) => provider !== missing)) {
      await server.register({ name, register: () => {} })
    }
    await server.register(routesPlugin)

    await expect(server.initialize()).rejects.toThrow(missing)
  })

  it('serves the generate route', async () => {
    const server = serverWithDefaultAuth()
    for (const name of PROVIDERS) {
      await server.register({ name, register: () => {} })
    }
    await server.register(routesPlugin)
    await server.initialize()

    expect(
      server.table().map(({ method, path }) => `${method} ${path}`)
    ).toEqual(['post /v1/public-register/{year}/generate'])
  })
})
