import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'
import { describe, expect } from 'vitest'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { overseasSiteDecisionsRepositoryPlugin } from './plugin.js'
import { buildOverseasSiteDecision } from './repository/contract/test-data.js'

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

describe('the overseas site decisions MongoDB adapter plugin', () => {
  it('provides a repository that keeps decisions in the database', async ({
    mongoClient
  }) => {
    const server = Hapi.server()
    server.decorate('server', 'db', mongoClient.db('epr-backend'))
    await server.register({ name: 'mongodb', register: () => {} })
    await server.register(
      /** @type {import('@hapi/hapi').Plugin<void>} */ (
        /** @type {unknown} */ (overseasSiteDecisionsRepositoryPlugin)
      )
    )
    await server.initialize()
    const repository = /** @type {ServerApp} */ (server.app)
      .overseasSiteDecisionsRepository
    const decision = buildOverseasSiteDecision({ orsId: '999' })

    await repository.record(decision)

    expect(await repository.find(decision)).toEqual(decision)
    await server.stop()
  })
})
