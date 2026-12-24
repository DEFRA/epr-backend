import { existsSync } from 'node:fs'
import { MongoClient } from 'mongodb'

import { startMongoReplicaSet, startMongoServer } from './mongo-server.js'

/** @import { RunningMongo } from './mongo-server.js' */

/**
 * @param {RunningMongo} mongo
 * @returns {Promise<string>}
 */
const folderOf = async ({ uri }) => {
  const client = await MongoClient.connect(uri)
  try {
    const { parsed } = await client.db('admin').command({ getCmdLineOpts: 1 })
    return parsed.storage.dbPath
  } finally {
    await client.close()
  }
}

describe('startMongoServer', () => {
  it('stops each server and removes its folder when several run at once', async () => {
    const first = await startMongoServer()
    const second = await startMongoServer()
    const firstFolder = await folderOf(first)
    const secondFolder = await folderOf(second)

    await first.stop()

    expect(existsSync(firstFolder)).toBe(false)
    await expect(folderOf(second)).resolves.toBe(secondFolder)

    await second.stop()

    expect(existsSync(secondFolder)).toBe(false)
  })
})

describe.each([
  ['startMongoServer', startMongoServer],
  ['startMongoReplicaSet', startMongoReplicaSet]
])('a server from %s', (_name, start) => {
  it('makes no socket file in /tmp', async () => {
    const mongo = await start()
    const { port } = new URL(mongo.uri)

    const madeSocket = existsSync(`/tmp/mongodb-${port}.sock`)
    await mongo.stop()

    expect(madeSocket).toBe(false)
  })
})
