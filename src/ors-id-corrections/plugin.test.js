import Hapi from '@hapi/hapi'
import { MongoClient } from 'mongodb'
import { describe, expect } from 'vitest'

import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { orsIdCorrectionsRepositoryPlugin } from './plugin.js'
import { buildPendingCorrection } from './repository/contract/test-data.js'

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

describe('the ORS ID corrections MongoDB adapter plugin', () => {
  it('provides a repository that keeps corrections in the database', async ({
    mongoClient
  }) => {
    const server = Hapi.server()
    server.decorate('server', 'db', mongoClient.db('epr-backend'))
    await server.register({ name: 'mongodb', register: () => {} })
    await server.register(orsIdCorrectionsRepositoryPlugin)
    await server.initialize()
    const repository = /** @type {ServerApp} */ (server.app)
      .orsIdCorrectionsRepository
    const correction = buildPendingCorrection({
      registrationNumber: toRegistrationNumber('R27EXPLUGIN')
    })

    await repository.create(correction)

    expect(await repository.find(correction)).toStrictEqual(correction)
    await server.stop()
  })
})
