import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient, ObjectId } from 'mongodb'
import { describe, expect, vi } from 'vitest'

import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { WASTE_RECORD_TYPE } from '../domain/model.js'
import {
  SUMMARY_LOG_ROW_STATES_COLLECTION_NAME,
  ensureSummaryLogRowStatesCollection
} from '../repository/mongodb.js'
import { runDuplicateRowImpact } from './run-duplicate-row-impact.js'

/** @import { Db } from 'mongodb' */

const it = mongoIt.extend({
  database: async (/** @type {*} */ { db }, use) => {
    const client = await MongoClient.connect(db)
    const database = client.db('run-duplicate-row-impact')
    await database.dropDatabase()
    await use(database)
    await client.close()
  }
})

const REGISTRATION_NUMBER = 'R26SR500303'

/**
 * Stores one row holding two states under one summary log, which agree on
 * every field the measurement compares.
 *
 * @param {Db} database
 */
const seedDuplicate = async (database) => {
  const state = () => ({
    organisationNumber: '500303',
    registrationNumber: REGISTRATION_NUMBER,
    accreditationNumber: null,
    year: 2026,
    wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
    rowId: 'row-1',
    contentHash: new ObjectId().toHexString(),
    processingType: 'REPROCESSOR_INPUT',
    data: { TONNAGE_RECEIVED_FOR_RECYCLING: 7 },
    classification: {
      outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
      reasons: [],
      transactionAmount: 0
    },
    summaryLogIds: ['file-1']
  })
  await database
    .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
    .insertMany([state(), state()])
  await ensureSummaryLogRowStatesCollection(database)
}

/**
 * @param {Db} database
 * @param {object} [overrides]
 */
const serverOver = (database, overrides = {}) => {
  const lock = { free: vi.fn(async () => {}) }
  return {
    lock,
    server: /** @type {*} */ ({
      db: database,
      logger: { info: vi.fn(), error: vi.fn() },
      locker: { lock: async () => lock },
      app: {
        summaryLogsRepository: { findLatestSubmitted: async () => null },
        reportsRepository: {
          findPeriodicReport: async () => null,
          findReportById: async () => {
            throw new Error('no report is stored')
          }
        },
        organisationAdministrationRepository: {
          findByOrganisationNumbers: async () => []
        }
      },
      ...overrides
    })
  }
}

describe('runDuplicateRowImpact', () => {
  it('measures under the lock and frees it', async (/** @type {*} */ {
    database
  }) => {
    await seedDuplicate(database)
    const { server, lock } = serverOver(database)

    await runDuplicateRowImpact(server)

    expect(server.logger.info).toHaveBeenCalledTimes(2)
    expect(server.logger.info.mock.calls[0][0].message).toContain(
      'differingFields=none rowsWithoutLiveState=1'
    )
    expect(server.logger.error).not.toHaveBeenCalled()
    expect(lock.free).toHaveBeenCalledOnce()
  })

  it('skips the measurement when another instance holds the lock', async (/** @type {*} */ {
    database
  }) => {
    const { server } = serverOver(database, {
      locker: { lock: async () => null }
    })

    await runDuplicateRowImpact(server)

    expect(server.logger.info.mock.calls).toEqual([
      [{ message: 'Unable to obtain lock, skipping duplicate row impact' }]
    ])
  })

  it('names a failure by its kind alone, so no document content it quotes reaches the log', async (/** @type {*} */ {
    database
  }) => {
    await seedDuplicate(database)
    const { server, lock } = serverOver(database)
    server.app.organisationAdministrationRepository.findByOrganisationNumbers =
      async () => {
        throw Object.assign(
          new TypeError(`unexpected organisation ${REGISTRATION_NUMBER}`),
          { codeName: 'BadValue' }
        )
      }

    await runDuplicateRowImpact(server)

    expect(server.logger.error.mock.calls).toEqual([
      [{ message: 'Duplicate row impact failed: TypeError BadValue' }]
    ])
    expect(server.logger.info).not.toHaveBeenCalled()
    expect(lock.free).toHaveBeenCalledOnce()
  })

  it('names a failure that carries no name', async (/** @type {*} */ {
    database
  }) => {
    const { server } = serverOver(database, {
      locker: {
        lock: async () => {
          throw Object.create(null)
        }
      }
    })

    await runDuplicateRowImpact(server)

    expect(server.logger.error.mock.calls).toEqual([
      [{ message: 'Duplicate row impact failed: unknown error' }]
    ])
  })
})
