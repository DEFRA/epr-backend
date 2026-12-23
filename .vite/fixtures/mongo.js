import { test as baseTest } from 'vitest'

import { startMongoServer } from './mongo-server.js'

// The `db` fixture yields the in-memory Mongo URI (a string). vitest cannot
// infer a scoped fixture's value type in JSDoc, so the string type is asserted
// here, at the boundary, and flows to every consumer typed.
export const it =
  /** @type {import('vitest').TestAPI<{ db: string, laggingStores: { settled: () => Promise<void> } }>} */ (
    baseTest.extend({
      // A contract test releases its repository's lagging stores. A single MongoDB
      // server never lags, so there is nothing to release.
      // eslint-disable-next-line no-empty-pattern
      laggingStores: async ({}, use) => {
        await use({ settled: async () => {} })
      },
      db: [
        // eslint-disable-next-line no-empty-pattern
        async ({}, use) => {
          const mongo = await startMongoServer()
          process.env.MONGO_URI = mongo.uri

          await use(mongo.uri)

          await mongo.stop()
        },
        { scope: 'file' }
      ]
    })
  )
