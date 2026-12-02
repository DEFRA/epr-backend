import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'

import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { overseasSiteInvestigationFlagsRepositoryPlugin } from './plugin.js'
import { buildOverseasSiteInvestigationFlag } from './repository/contract/test-data.js'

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

describe('the overseas site investigation flags MongoDB adapter plugin', () => {
  it('provides a repository that keeps flags in the database', async ({
    mongoClient
  }) => {
    const server = Hapi.server()
    server.decorate('server', 'db', mongoClient.db('epr-backend'))
    await server.register({ name: 'mongodb', register: () => {} })
    await server.register(overseasSiteInvestigationFlagsRepositoryPlugin)
    await server.initialize()
    const repository = /** @type {ServerApp} */ (server.app)
      .overseasSiteInvestigationFlagsRepository
    const flag = buildOverseasSiteInvestigationFlag({ orsId: '999' })

    await repository.create(flag)

    expect(await repository.list()).toContainEqual(flag)
    await server.stop()
  })
})
