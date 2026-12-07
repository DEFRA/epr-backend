import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'
import { describe, expect } from 'vitest'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { overseasSiteMatchDecisionsRepositoryPlugin } from './plugin.js'
import { buildOverseasSiteMatchDecision } from './repository/contract/test-data.js'

/** @import { ServerApp } from '#common/hapi-types.js' */

const it =
  /** @type {import('vitest').TestAPI<{ mongoClient: MongoClient }>} */ (
    mongoIt.extend({
      mongoClient: async ({ db }, use) => {
        const client = await MongoClient.connect(db)
        await use(client)
        await client.close()
      }
    })
  )

describe('the overseas site match decisions MongoDB adapter plugin', () => {
  it('provides a repository that keeps decisions in the database', async ({
    mongoClient
  }) => {
    const server = Hapi.server()
    server.decorate('server', 'db', mongoClient.db('epr-backend'))
    await server.register({ name: 'mongodb', register: () => {} })
    await server.register(overseasSiteMatchDecisionsRepositoryPlugin)
    await server.initialize()
    const repository = /** @type {ServerApp} */ (server.app)
      .overseasSiteMatchDecisionsRepository
    const decision = buildOverseasSiteMatchDecision({ orsId: '999' })

    await repository.create(decision)

    expect(await repository.find(decision)).toEqual(decision)
    await server.stop()
  })
})
