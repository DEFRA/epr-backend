import Hapi from '@hapi/hapi'
import { describe, expect, it } from 'vitest'

import { wasteBalancesRoutesPlugin } from './plugin.js'

const serverWithDefaultAuth = () => {
  const server = Hapi.server()
  server.auth.scheme('anyone', () => ({
    authenticate: (_request, h) => h.authenticated({ credentials: {} })
  }))
  server.auth.strategy('anyone', 'anyone')
  server.auth.default('anyone')
  return server
}

const routesPlugin = {
  plugin: /** @type {import('@hapi/hapi').Plugin<unknown>} */ (
    /** @type {unknown} */ (wasteBalancesRoutesPlugin)
  ),
  options: { decemberWaste: { windowStart: '12-01' } }
}

const PROVIDERS = [
  'ledgerRepository',
  'organisationReadRepository',
  'packagingRecyclingNotesRepository',
  'summaryLogRowStatesRepository',
  'wasteBalanceService'
]

const REGISTRATION =
  '/organisations/{organisationNumber}/registrations/{registrationNumber}'

const ROUTES = [
  'get /organisations/{organisationNumber}/waste-balances/{year}',
  'get /v1/admin/waste-balances/credited-tonnage',
  `get ${REGISTRATION}/ledger/{year}`,
  `get ${REGISTRATION}/accreditations/{year}/ledger`,
  `get ${REGISTRATION}/accreditations/{year}/waste-balance`,
  `post ${REGISTRATION}/accreditations/{year}/waste-balance-transfers`
]

describe('the waste balances routes plugin', () => {
  it('declares exactly these dependencies', () => {
    expect(wasteBalancesRoutesPlugin.dependencies).toEqual(PROVIDERS)
  })

  it.for(PROVIDERS)('refuses to start without %s', async (missing) => {
    const server = serverWithDefaultAuth()
    for (const name of PROVIDERS.filter((provider) => provider !== missing)) {
      await server.register({ name, register: () => {} })
    }
    await server.register(routesPlugin)

    await expect(server.initialize()).rejects.toThrow(missing)
  })

  it('serves the waste balance routes', async () => {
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
