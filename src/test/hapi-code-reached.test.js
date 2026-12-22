import { globSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { hapiCodeReachedFrom } from './hapi-code-reached.js'

const INDEX = 'src/probe/index.js'

describe('the Hapi code a module index reaches', () => {
  it.each(globSync('src/*/index.js'))('is none from %s', (index) => {
    expect(hapiCodeReachedFrom(index)).toEqual([])
  })

  it.each([
    [
      'a route',
      `export { reportsStatus } from '#reports/routes/status.js'`,
      `${INDEX} > src/reports/routes/status.js: a route`
    ],
    [
      'a route outside a routes folder',
      `export const list = { method: 'GET', path: '/v1/probes' }`,
      `${INDEX}: a route`
    ],
    [
      "a module's plugin",
      `export { reportsRoutesPlugin } from '#reports/plugin.js'`,
      `${INDEX} > src/reports/plugin.js: a plugin`
    ],
    [
      'a shared plugin',
      `import '#plugins/port-adapter.js'`,
      `${INDEX} > src/plugins/port-adapter.js: a plugin`
    ],
    [
      'a plugin in a file not named as one',
      `export const probe = { name: 'probe', register(server) { server.route([]) } }`,
      `${INDEX}: a plugin`
    ],
    [
      'an adapter',
      `export * from '#waste-balances/repository/ledger-mongodb.js'`,
      `${INDEX} > src/waste-balances/repository/ledger-mongodb.js: an adapter`
    ],
    [
      "an adapter not named as one, by its store's client",
      `import { MongoClient } from 'mongodb'`,
      `${INDEX}: an adapter, by loading mongodb`
    ],
    [
      'an adapter that sends email',
      `export { sendEmail } from '#common/helpers/notify.js'`,
      `${INDEX} > src/common/helpers/notify.js: an adapter, by loading notifications-node-client`
    ],
    [
      'the Hapi server',
      `import Hapi from '@hapi/hapi'`,
      `${INDEX}: Hapi, by loading @hapi/hapi`
    ],
    [
      'a Hapi plugin package',
      `import HapiSwagger from 'hapi-swagger'`,
      `${INDEX}: Hapi, by loading hapi-swagger`
    ],
    [
      'a function that takes the request toolkit',
      `export { respondWithJsonApiErrors } from '#common/helpers/json-api.js'`,
      `${INDEX} > src/common/helpers/json-api.js: a function that takes the request toolkit`
    ],
    [
      'a function that ignores the request toolkit it takes',
      `export const refusal = () => (_request, _h) => { throw new Error() }`,
      `${INDEX}: a function that takes the request toolkit`
    ],
    [
      'a route loaded by import()',
      `export const load = () => import('#reports/routes/status.js')`,
      `${INDEX} > src/reports/routes/status.js: a route`
    ],
    [
      'an import it cannot follow',
      'export const load = (name) => import(name)',
      `${INDEX}: an import of a computed path`
    ]
  ])('includes %s', (_kind, source, expected) => {
    expect(hapiCodeReachedFrom(INDEX, { [INDEX]: source })).toEqual([expected])
  })

  it('includes a route several files deep, with the files that lead to it', () => {
    const probes = {
      [INDEX]: `export { a } from './domain/a.js'`,
      'src/probe/domain/a.js': `import { b } from '../application/b.js'`,
      'src/probe/application/b.js': `export * from './c.js'`,
      'src/probe/application/c.js': `import '#reports/routes/status.js'`
    }

    expect(hapiCodeReachedFrom(INDEX, probes)).toEqual([
      `${Object.keys(probes).join(' > ')} > src/reports/routes/status.js: a route`
    ])
  })

  it('leaves out Boom, the logger, a port, a schema and a JSDoc type import', () => {
    const source = `
      import Boom from '@hapi/boom'
      import { logger } from '#common/helpers/logging/logger.js'
      export * from '#waste-balances/repository/ledger-port.js'
      export * from '#waste-balances/repository/ledger-schema.js'
      /** @import { Server } from '@hapi/hapi' */
      /** @type {import('#reports/plugin.js')} */
      export const probe = null
    `

    expect(hapiCodeReachedFrom(INDEX, { [INDEX]: source })).toEqual([])
  })
})
