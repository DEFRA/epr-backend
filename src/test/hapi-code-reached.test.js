import { globSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { hapiCodeReachedFrom } from './hapi-code-reached.js'

const INDEX = 'src/probe/index.js'

// The first case parses almost every file, which can take seconds on a busy machine.
describe('the Hapi code a module index reaches', { timeout: 30_000 }, () => {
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
      `export const list = { method: 'GET', path: '/v1/probes', handler: list }`,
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
      `export const probe = { name: 'probe', register() {} }`,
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
      'an adapter that takes the database',
      `export const read = (db) => db.collection('probe').findOne()`,
      `${INDEX}: an adapter, by its parameter db`
    ],
    [
      'an adapter that takes the database among its options',
      `export const read = async ({ db }) => db.collection('probe').findOne()`,
      `${INDEX}: an adapter, by its parameter db`
    ],
    [
      'an adapter that takes a collection',
      `export * from '#common/helpers/drop-index-if-present.js'`,
      `${INDEX} > src/common/helpers/drop-index-if-present.js: an adapter, by its parameter collection`
    ],
    [
      'an adapter that takes the database deeper in its options',
      `export const read = ({ deps: { db } }) => db.collection('probe')`,
      `${INDEX}: an adapter, by its parameter db`
    ],
    [
      "an adapter that loads part of its store's client",
      `import { Collection } from 'mongodb/lib/collection.js'`,
      `${INDEX}: an adapter, by loading mongodb/lib/collection.js`
    ],
    [
      'an adapter that calls an API',
      `export const read = (url) => fetch(url)`,
      `${INDEX}: an adapter, by calling fetch`
    ],
    [
      'a function that takes the Hapi server',
      `export const wire = (server) => server.ext('onRequest', () => null)`,
      `${INDEX}: a function that takes the Hapi server, by its parameter server`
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
      `export const answer = (_request, h) => h.response()`,
      `${INDEX}: a function that takes the request toolkit, by its parameter h`
    ],
    [
      'a function that takes the request toolkit among the rest of its parameters',
      `export const answer = (...[_request, h]) => h.response()`,
      `${INDEX}: a function that takes the request toolkit, by its parameter h`
    ],
    [
      'a function that ignores the request toolkit it takes',
      `export * from '#common/helpers/response-validation.js'`,
      `${INDEX} > src/common/helpers/response-validation.js: a function that takes the request toolkit, by its parameter _h`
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

  it('leaves out an object that only shares key names with a route or a plugin', () => {
    const source = `
      export const refusal = { method: 'POST', path: ['material'] }
      export const totals = { register: '2026' }
    `

    expect(hapiCodeReachedFrom(INDEX, { [INDEX]: source })).toEqual([])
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
