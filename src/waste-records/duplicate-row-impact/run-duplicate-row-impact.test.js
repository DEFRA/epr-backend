import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient, MongoServerError, ObjectId } from 'mongodb'
import { describe, expect, vi } from 'vitest'

import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { WASTE_RECORD_TYPE } from '../domain/model.js'
import {
  SUMMARY_LOG_ROW_STATES_COLLECTION_NAME,
  ensureSummaryLogRowStatesCollection
} from '../repository/mongodb.js'
import { runDuplicateRowImpact } from './run-duplicate-row-impact.js'

/**
 * @import { Db } from 'mongodb'
 * @import { Mock, TestAPI } from 'vitest'
 * @import { MeasuringServer } from './run-duplicate-row-impact.js'
 */

const it = /** @type {TestAPI<{ database: Db }>} */ (
  mongoIt.extend({
    database: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      const database = client.db('run-duplicate-row-impact')
      await database.dropDatabase()
      await use(database)
      await client.close()
    }
  })
)

const REGISTRATION_NUMBER = 'R26SR500303'

/**
 * Stores one row holding two states under one summary log, which agree on
 * every field the measurement compares except the data fields named.
 *
 * @param {Db} database
 * @param {Record<string, true>} [differingData]
 */
const seedDuplicate = async (database, differingData = {}) => {
  const state = (/** @type {number} */ value) => ({
    organisationNumber: '500303',
    registrationNumber: REGISTRATION_NUMBER,
    accreditationNumber: null,
    year: 2026,
    wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
    rowId: 'row-1',
    contentHash: new ObjectId().toHexString(),
    processingType: 'REPROCESSOR_INPUT',
    data: {
      TONNAGE_RECEIVED_FOR_RECYCLING: 7,
      ...Object.fromEntries(
        Object.keys(differingData).map((field) => [field, value])
      )
    },
    classification: {
      outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
      reasons: [],
      transactionAmount: 0
    },
    summaryLogIds: ['file-1']
  })
  await database
    .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
    .insertMany([state(1), state(2)])
  await ensureSummaryLogRowStatesCollection(database)
}

/**
 * @param {Db} database
 * @returns {MeasuringServer & { logger: { info: Mock, error: Mock } }}
 */
const serverOver = (database) => ({
  db: database,
  logger: { info: vi.fn(), error: vi.fn() },
  app: {
    summaryLogsRepository: { findLatestSubmitted: async () => null },
    reportsRepository: {
      findPeriodicReport: async () => null,
      findReportById: async () => {
        throw new Error('no report is stored')
      }
    },
    summaryLogRowStatesRepository: {
      findWasteRecordStatesForSummaryLog: async () => []
    }
  }
})

/**
 * @param {{ logger: { info: Mock } }} server
 * @returns {string[]}
 */
const loggedMessages = (server) =>
  server.logger.info.mock.calls.map(([{ message }]) => message)

describe('runDuplicateRowImpact', () => {
  it('logs what it measures on an overall line and a line per submission group', async ({
    database
  }) => {
    await seedDuplicate(database)
    const server = serverOver(database)

    await runDuplicateRowImpact(server)

    const messages = loggedMessages(server)
    expect(messages.map((message) => message.split(':')[0])).toEqual([
      'Duplicate row states, overall',
      'Duplicate row states, reports of the current submission',
      'Duplicate row states, reports of an earlier submission',
      'Duplicate row states, reports never submitted'
    ])
    expect(messages[0]).toContain('allDuplicatesListed=yes summaryLogs=1')
    expect(messages[0]).toContain('rowsWithoutLiveState=1 differingFields=none')
    expect(messages[0]).toContain('stillLatestExtraTonnageReceived=0')
    expect(server.logger.error).not.toHaveBeenCalled()
  })

  it('moves the still-latest tonnage to a line of its own when the overall line would grow too long', async ({
    database
  }) => {
    const fields = Array.from(
      { length: 15 },
      (_, index) => `A_TEMPLATE_COLUMN_WITH_A_LONG_NAME_${index}`
    )
    await seedDuplicate(
      database,
      Object.fromEntries(fields.map((field) => [field, true]))
    )
    const server = serverOver(database)

    await runDuplicateRowImpact(server)

    const messages = loggedMessages(server)
    expect(messages.map((message) => message.split(':')[0])).toEqual([
      'Duplicate row states, overall',
      'Duplicate row states, still-latest extra tonnage',
      'Duplicate row states, reports of the current submission',
      'Duplicate row states, reports of an earlier submission',
      'Duplicate row states, reports never submitted'
    ])
    expect(messages[0]).toContain(`data.${fields[14]}:1`)
    expect(messages[0]).not.toContain('stillLatestExtra')
    expect(messages[1]).toContain('stillLatestExtraTonnageReceived=0')
    for (const message of messages) {
      expect(message.length).toBeLessThan(1000)
    }
  })

  it('says when MongoDB did not list every duplicate', async ({ database }) => {
    await seedDuplicate(database)
    const server = serverOver(database)
    // MongoDB 7 says this once the documents breaking uniqueness fill a fixed
    // share of a response, which takes hundreds of thousands to seed.
    vi.spyOn(database, 'command').mockRejectedValueOnce(
      new MongoServerError({
        ok: 0,
        codeName: 'CannotConvertIndexToUnique',
        errmsg:
          'Cannot convert the index to unique. Too many conflicting documents were detected. Please resolve them and rerun collMod.',
        violations: []
      })
    )

    await runDuplicateRowImpact(server)

    expect(server.logger.info.mock.calls[0][0].message).toContain(
      'allDuplicatesListed=no'
    )
  })

  it('names a failure by its kind alone, so no document content it quotes reaches the log', async ({
    database
  }) => {
    await seedDuplicate(database)
    const server = serverOver(database)
    server.app.summaryLogsRepository.findLatestSubmitted = async () => {
      throw Object.assign(
        new TypeError(`unexpected registration ${REGISTRATION_NUMBER}`),
        { codeName: 'BadValue' }
      )
    }

    await runDuplicateRowImpact(server)

    expect(server.logger.error.mock.calls).toEqual([
      [{ message: 'Duplicate row impact failed: TypeError BadValue' }]
    ])
    expect(server.logger.info).not.toHaveBeenCalled()
  })

  it.for([
    ['nothing', undefined],
    ['null', null],
    ['an object with no name', { codeName: 1 }]
  ])(
    'names a failure that rejects with %s',
    async ([, rejection], { database }) => {
      await seedDuplicate(database)
      const server = serverOver(database)
      server.app.summaryLogsRepository.findLatestSubmitted = () =>
        Promise.reject(rejection)

      await runDuplicateRowImpact(server)

      expect(server.logger.error.mock.calls).toEqual([
        [{ message: 'Duplicate row impact failed: unknown error' }]
      ])
    }
  )
})
