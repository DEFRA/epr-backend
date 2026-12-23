import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'

import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server'
import { inject } from 'vitest'

/**
 * A running in-memory MongoDB. Whoever starts one stops it.
 * @typedef {{ uri: string, stop: () => Promise<void> }} RunningMongo
 */

const newDatabaseFolder = () =>
  mkdtemp(path.join(inject('mongoRunFolder'), 'db-'))

/**
 * @param {MongoMemoryServer | MongoMemoryReplSet} server
 * @returns {RunningMongo}
 */
const running = (server) => ({
  uri: server.getUri(),
  stop: async () => {
    // `force` removes a folder the library was given rather than made itself.
    await server.stop({ doCleanup: true, force: true })
  }
})

export const startMongoServer = async () =>
  running(
    await MongoMemoryServer.create({
      instance: { dbPath: await newDatabaseFolder() }
    })
  )

export const startMongoReplicaSet = async () =>
  running(
    await MongoMemoryReplSet.create({
      replSet: { count: 1 },
      instanceOpts: [{ dbPath: await newDatabaseFolder() }]
    })
  )
