import { beforeEach, describe, expect } from 'vitest'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient } from 'mongodb'
import { randomUUID } from 'node:crypto'
import { createReportsRepository } from './mongodb.js'
import { testReportsRepositoryContract } from './port.contract.js'
import {
  buildCreateReportParams,
  createAndSubmitReport,
  DEFAULT_CHANGED_BY,
  DEFAULT_ORG_NUMBER,
  DEFAULT_REG_NUMBER,
  DEFAULT_REPORT_YEAR
} from '#root/reports/repository/contract/test-data.js'
import { MONTHLY_PERIODS } from '#root/reports/domain/period-labels.js'
import {
  REPORT_STATUS,
  REPORT_STATUS_SLOT
} from '#reports/domain/report-status.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { createMockDb } from '#test/mock-db.js'
import { createMongoError } from '#test/mongo-error.js'

/**
 * @import { ReportsRepositoryFactory } from './port.js'
 * @typedef {{
 *   mongoClient: MongoClient,
 *   reportsRepository: ReportsRepositoryFactory
 * }} ReportsFixtures
 */

const DATABASE_NAME = 'epr-backend'
const LEGACY_REPORT_ID = '9f1d3c2a-5b47-4e18-9c60-2d7a8e4f1b03'

/**
 * Wraps a database so that each read of the reports collection returns what it
 * read only after `beforeReturning` has run, as a secondary that lags behind
 * the primary would.
 *
 * @param {import('mongodb').Db} database
 * @param {() => Promise<void>} beforeReturning
 * @returns {import('mongodb').Db}
 */
const withLaggingReportReads = (database, beforeReturning) => {
  /**
   * @param {object} target
   * @param {string | symbol} property
   */
  const bound = (target, property) => {
    const value = Reflect.get(target, property)
    return typeof value === 'function' ? value.bind(target) : value
  }
  /** @param {import('mongodb').Collection} collection */
  const laggingFind =
    (collection) =>
    /**
     * @param {import('mongodb').Filter<import('mongodb').Document>} filter
     * @param {import('mongodb').FindOptions} [options]
     */
    (filter, options) => {
      const cursor = collection.find(filter, options)
      return {
        toArray: async () => {
          const read = await cursor.toArray()
          await beforeReturning()
          return read
        }
      }
    }
  /** @param {import('mongodb').Collection} collection */
  const laggingCollection = (collection) =>
    new Proxy(collection, {
      get: (target, property) =>
        property === 'find' ? laggingFind(target) : bound(target, property)
    })
  return new Proxy(database, {
    get: (target, property) =>
      property === 'collection'
        ? /** @param {string} name */ (name) =>
            laggingCollection(target.collection(name))
        : bound(target, property)
  })
}

const it = /** @type {import('vitest').TestAPI<ReportsFixtures>} */ (
  mongoIt.extend({
    mongoClient: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      await use(client)
      await client.close()
    },

    reportsRepository: async ({ mongoClient }, use) => {
      const database = mongoClient.db(DATABASE_NAME)
      const factory = await createReportsRepository(database)
      await use(factory)
    }
  })
)

describe('MongoDB reports repository', () => {
  beforeEach(
    /** @param {ReportsFixtures} fixture */ async ({ mongoClient }) => {
      const database = mongoClient.db(DATABASE_NAME)
      await database.collection('reports').deleteMany({})
    }
  )

  it('creates a repository', ({ reportsRepository }) => {
    expect(reportsRepository).toBeDefined()
  })

  describe('reports repository contract', () => {
    testReportsRepositoryContract(it)
  })

  describe('backward compatibility with already-coerced report documents', () => {
    it(
      'resolves the correct start/end-of-day boundary for a report persisted before the bare-date schema fix',
      /** @param {ReportsFixtures} fixture */ async ({
        mongoClient,
        reportsRepository
      }) => {
        const database = mongoClient.db(DATABASE_NAME)
        await database.collection('reports').insertOne(
          /** @type {any} */ ({
            _id: 'legacy-report-1',
            id: 'legacy-report-1',
            version: 1,
            schemaVersion: 1,
            organisationId: '507f1f77bcf86cd799439011',
            registrationId: '507f1f77bcf86cd799439012',
            year: 2024,
            cadence: 'monthly',
            period: 1,
            submissionNumber: 1,
            startDate: '2024-01-01T00:00:00.000Z',
            endDate: '2024-01-31T00:00:00.000Z',
            dueDate: '2024-02-21T00:00:00.000Z',
            prn: { issuedTonnage: 100 },
            status: {
              currentStatus: 'submitted',
              currentStatusAt: '2024-02-01T00:00:00.000Z',
              submitted: { at: '2024-02-01T00:00:00.000Z', by: { id: 'u' } },
              history: []
            }
          })
        )

        const repository = reportsRepository()
        const [periodicReport] = await repository.findAllPeriodicReports()
        const slot =
          /** @type {NonNullable<typeof periodicReport.reports.monthly>} */ (
            periodicReport.reports.monthly
          )[1]

        expect(slot.startDate).toBe('2024-01-01')
        expect(slot.endDate).toBe('2024-01-31')
        expect(slot.dueDate).toBe('2024-02-21')
      }
    )

    it(
      'returns bare dates from findReportById for a report persisted before the bare-date schema fix',
      /** @param {ReportsFixtures} fixture */ async ({
        mongoClient,
        reportsRepository
      }) => {
        const database = mongoClient.db(DATABASE_NAME)
        await database.collection('reports').insertOne(
          /** @type {any} */ ({
            _id: 'legacy-report-2',
            id: LEGACY_REPORT_ID,
            version: 1,
            schemaVersion: 1,
            organisationId: '507f1f77bcf86cd799439021',
            registrationId: '507f1f77bcf86cd799439022',
            year: 2024,
            cadence: 'monthly',
            period: 1,
            submissionNumber: 1,
            startDate: '2024-01-01T00:00:00.000Z',
            endDate: '2024-01-31T00:00:00.000Z',
            dueDate: '2024-02-21T00:00:00.000Z',
            status: {
              currentStatus: 'submitted',
              currentStatusAt: '2024-02-01T00:00:00.000Z',
              submitted: { at: '2024-02-01T00:00:00.000Z', by: { id: 'u' } },
              history: []
            }
          })
        )

        const report =
          await reportsRepository().findReportById(LEGACY_REPORT_ID)

        expect({
          startDate: report.startDate,
          endDate: report.endDate,
          dueDate: report.dueDate
        }).toStrictEqual({
          startDate: '2024-01-01',
          endDate: '2024-01-31',
          dueDate: '2024-02-21'
        })
      }
    )

    it(
      'omits the database ids from a report created before they were dropped',
      /** @param {ReportsFixtures} fixture */ async ({
        mongoClient,
        reportsRepository
      }) => {
        const reportId = randomUUID()
        const database = mongoClient.db(DATABASE_NAME)
        await database.collection('reports').insertOne(
          /** @type {any} */ ({
            _id: reportId,
            id: reportId,
            version: 1,
            schemaVersion: 1,
            organisationId: '507f1f77bcf86cd799439031',
            registrationId: '507f1f77bcf86cd799439032',
            year: 2024,
            cadence: 'monthly',
            period: 1,
            submissionNumber: 1,
            startDate: '2024-01-01T00:00:00.000Z',
            endDate: '2024-01-31T00:00:00.000Z',
            dueDate: '2024-02-21T00:00:00.000Z',
            status: {
              currentStatus: 'submitted',
              currentStatusAt: '2024-02-01T00:00:00.000Z',
              submitted: { at: '2024-02-01T00:00:00.000Z', by: { id: 'u' } },
              history: []
            }
          })
        )

        const report = await reportsRepository().findReportById(reportId)

        expect(report).not.toHaveProperty('organisationId')
        expect(report).not.toHaveProperty('registrationId')
      }
    )
  })

  it(
    'keeps one report per slot by number, and drops the indexes it supersedes',
    /** @param {ReportsFixtures} fixture */ async ({ mongoClient }) => {
      const database = mongoClient.db(`${DATABASE_NAME}-${randomUUID()}`)
      const collection = database.collection('reports')
      await collection.createIndex({ organisationId: 1, registrationId: 1 })
      await collection.createIndex({
        organisationNumber: 1,
        registrationNumber: 1
      })
      await collection.createIndex(
        {
          organisationId: 1,
          registrationId: 1,
          year: 1,
          cadence: 1,
          period: 1,
          submissionNumber: 1
        },
        { unique: true }
      )
      await collection.createIndex(
        {
          organisationId: 1,
          registrationId: 1,
          year: 1,
          cadence: 1,
          period: 1
        },
        { unique: true, name: 'reports_one_active_draft_per_period' }
      )

      await createReportsRepository(database)

      const indexes = await collection.indexes()
      expect(
        indexes.filter(({ unique }) => unique).map(({ key }) => key)
      ).toStrictEqual([
        { id: 1 },
        {
          organisationNumber: 1,
          registrationNumber: 1,
          year: 1,
          cadence: 1,
          period: 1,
          submissionNumber: 1
        },
        {
          organisationNumber: 1,
          registrationNumber: 1,
          year: 1,
          cadence: 1,
          period: 1
        }
      ])
      expect(indexes.map(({ key }) => key)).not.toContainEqual(
        expect.objectContaining({ organisationId: 1 })
      )
      expect(indexes.map(({ key }) => key)).not.toContainEqual({
        organisationNumber: 1,
        registrationNumber: 1
      })
      await database.dropDatabase()
    }
  )

  it(
    'does not flag for resubmission a report unsubmitted after the read that chose it',
    /** @param {ReportsFixtures & { laggingStores: { settled: () => Promise<void> } }} fixture */ async ({
      mongoClient,
      laggingStores
    }) => {
      const database = mongoClient.db(DATABASE_NAME)
      const repository = (await createReportsRepository(database))()
      const reportId = await createAndSubmitReport(repository, laggingStores)
      const unsubmit = () =>
        repository.updateReportStatus({
          reportId,
          version: 3,
          status: REPORT_STATUS.READY_TO_SUBMIT,
          slot: REPORT_STATUS_SLOT.UNSUBMITTED,
          changedBy: DEFAULT_CHANGED_BY
        })
      const lagging = (
        await createReportsRepository(
          withLaggingReportReads(database, async () => {
            await unsubmit()
          })
        )
      )()

      const flagged = await lagging.markSubmittedReportsRequiringResubmission({
        organisationNumber: DEFAULT_ORG_NUMBER,
        registrationNumber: DEFAULT_REG_NUMBER,
        summaryLogId: toSummaryLogFileId('sl-id-new-000000000000000000000002'),
        uploadedAt: '2026-06-01T12:00:00.000Z',
        periods: [
          {
            year: DEFAULT_REPORT_YEAR,
            cadence: 'monthly',
            period: MONTHLY_PERIODS.January
          }
        ]
      })

      expect(flagged).toEqual([])
      const report = await repository.findReportById(reportId)
      expect(report.status.currentStatus).toBe(REPORT_STATUS.READY_TO_SUBMIT)
      expect(report.resubmissionRequired).toBeUndefined()
    }
  )

  describe('MongoDB-specific error handling', () => {
    it('re-throws non-duplicate key errors during createReport', async () => {
      const unexpectedError = createMongoError('Database connection lost', {
        code: 'ECONNREFUSED'
      })

      const mockDb = createMockDb({
        createIndex: async () => {},
        insertOne: async () => {
          throw unexpectedError
        }
      })

      const factory = await createReportsRepository(mockDb)
      const repository = factory()

      const params = buildCreateReportParams()

      await expect(repository.createReport(params)).rejects.toThrow(
        'Database connection lost'
      )
    })
  })
})
