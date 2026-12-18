import Hapi from '@hapi/hapi'
import { describe, expect, it } from 'vitest'

import { marketInsightsRoutesPlugin } from './plugin.js'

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
  /** @type {unknown} */ (marketInsightsRoutesPlugin)
)

const PROVIDERS = [
  'ledgerRepository',
  'organisationReadRepository',
  'reportsRepository',
  'summaryLogRowStatesRepository'
]

const PERIOD = '/v1/market-insights/{year}/{cadence}/{period}'

const ROUTES = [
  `get ${PERIOD}/workbook.xlsx`,
  `get ${PERIOD}/outstanding-returns`,
  `get ${PERIOD}/waste-balance`,
  `get ${PERIOD}/reprocessor-exporter-figures`,
  `get ${PERIOD}/export.zip`,
  `get ${PERIOD}/reprocessor-exporter-figures/{nation}`
]

describe('the market insights routes plugin', () => {
  it('declares exactly these dependencies', () => {
    expect(marketInsightsRoutesPlugin.dependencies).toEqual(PROVIDERS)
  })

  it.for(PROVIDERS)('refuses to start without %s', async (missing) => {
    const server = serverWithDefaultAuth()
    for (const name of PROVIDERS.filter((provider) => provider !== missing)) {
      await server.register({ name, register: () => {} })
    }
    await server.register(routesPlugin)

    await expect(server.initialize()).rejects.toThrow(missing)
  })

  it('serves the market insights routes', async () => {
    const server = serverWithDefaultAuth()
    for (const name of PROVIDERS) {
      await server.register({ name, register: () => {} })
    }
    await server.register(routesPlugin)
    await server.initialize()

    expect(
      server.table().map(({ method, path }) => `${method} ${path}`)
    ).toEqual(ROUTES)
  })
})
