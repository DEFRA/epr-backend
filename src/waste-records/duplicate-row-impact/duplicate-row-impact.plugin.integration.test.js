import Hapi from '@hapi/hapi'
import { it as mongoIt } from '#vite/fixtures/mongo.js'
import { MongoClient, ObjectId } from 'mongodb'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'

import { logger } from '#common/helpers/logging/logger.js'
import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { createOrganisationsRepository } from '#repositories/organisations/mongodb.js'
import {
  REPORT_STATUS,
  REPORT_STATUS_SLOT
} from '#reports/domain/report-status.js'
import {
  DEFAULT_CHANGED_BY,
  buildCreateReportParams
} from '#reports/repository/contract/test-data.js'
import { createReportsRepository } from '#reports/repository/mongodb.js'
import { reportsCollection } from '#reports/repository/mongodb-collection.js'
import { mongoReportsRepositoryPlugin } from '#reports/repository/mongodb.plugin.js'
import { toSummaryLogId } from '#summary-logs/domain/ids.js'
import { summaryLogFactory } from '#summary-logs/repository/contract/test-data.js'
import { createSummaryLogsRepository } from '#summary-logs/repository/mongodb.js'
import { mongoSummaryLogsRepositoryPlugin } from '#summary-logs/repository/mongodb.plugin.js'
import { partialMock } from '#test/type-helpers.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'

import { WASTE_RECORD_TYPE } from '../domain/model.js'
import { SUMMARY_LOG_ROW_STATES_COLLECTION_NAME } from '../repository/mongodb.js'
import { mongoSummaryLogRowStatesRepositoryPlugin } from '../repository/mongodb.plugin.js'
import { duplicateRowImpactPlugin } from './duplicate-row-impact.plugin.js'

/** @import { Plugin, Server } from '@hapi/hapi' */
/** @import { Db } from 'mongodb' */
/** @import { ReportStatus } from '#reports/domain/report-status.js' */

// The measurement is fire-and-forget at start, so this starts a server with
// the production repository plugins over a real database and reads what it
// logs.
vi.mock('#common/helpers/logging/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

const DATABASE_NAME = 'duplicate-row-impact'

const measurementPlugin = /** @type {Plugin<void>} */ (
  /** @type {unknown} */ (duplicateRowImpactPlugin)
)

/** @param {Db} database */
const databaseProvider = (database) => ({
  name: 'mongodb',
  /** @param {Server} server */
  register: (server) => {
    server.decorate('server', 'db', database)
  }
})

/**
 * @typedef {object} Fixtures
 * @property {Db} database
 */

const it = /** @type {import('vitest').TestAPI<Fixtures>} */ (
  mongoIt.extend({
    database: async ({ db }, use) => {
      const client = await MongoClient.connect(db)
      const database = client.db(DATABASE_NAME)
      await database.dropDatabase()
      await use(database)
      await client.close()
    }
  })
)

const LIVE = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [],
  transactionAmount: 0
}

const BACKFILLED = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [{ code: 'MISSING_REQUIRED_FIELD', field: 'SUPPLIER_POSTCODE' }],
  transactionAmount: 0
}

/**
 * A fresh document id that says it was written at the time given.
 *
 * @param {string} writtenAt
 */
const idWrittenAt = (writtenAt) =>
  ObjectId.createFromHexString(
    ObjectId.createFromTime(new Date(writtenAt).getTime() / 1000)
      .toHexString()
      .slice(0, 8) + new ObjectId().toHexString().slice(8)
  )

/**
 * @param {object} ledgerId
 * @param {string} writtenAt
 * @param {Record<string, unknown>} fields
 */
const rowState = (ledgerId, writtenAt, fields) => ({
  _id: idWrittenAt(writtenAt),
  ...ledgerId,
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  contentHash: new ObjectId().toHexString(),
  processingType: 'REPROCESSOR_INPUT',
  ...fields
})

const SUPPLIER = 'Acme Polymers Ltd'

/**
 * @param {string} date
 * @param {number} tonnage
 */
const receivedOn = (date, tonnage) => ({
  DATE_RECEIVED_FOR_REPROCESSING: date,
  TONNAGE_RECEIVED_FOR_RECYCLING: tonnage,
  SUPPLIER_NAME: SUPPLIER
})

/** @param {number} tonnage */
const receivedInJanuary = (tonnage) => receivedOn('2026-01-15', tonnage)

/**
 * @param {number} tonnage
 * @param {string} [supplierName]
 */
const receivedInFebruary = (tonnage, supplierName = SUPPLIER) => ({
  MONTH_RECEIVED_FOR_REPROCESSING: '2026-02-01',
  TONNAGE_RECEIVED_FOR_RECYCLING: tonnage,
  SUPPLIER_NAME: supplierName
})

/**
 * Seeds three organisations' duplicate row states, with the summary logs and
 * reports they reach.
 *
 * - The accredited ledger's first log holds one duplicated row, whose states
 *   agree on data. A later log replaced it. Its duplicate falls in January,
 *   whose first submission was superseded by a second, with a third still in
 *   progress, all created from the log and storing both states' tonnage. Its
 *   February report is unaffected. The later log, still the ledger's latest,
 *   holds a duplicated row too, in March, whose report predates the processing
 *   type being stored, so is undetermined.
 * - The registered-only ledger's log is still its latest. One duplicated row
 *   shows its live state and differs in its supplier. The other differs in
 *   its tonnage and shows none, so the report created from it is undetermined.
 * - The third ledger has no summary log stored. Its January report, submitted
 *   and then unsubmitted, stores both states' tonnage, so is overstated. Its
 *   February report stores one state's, as a report made from one record per
 *   row did, so is not overstated. Its March report stores a figure neither
 *   recount gives, so is undetermined.
 *
 * @param {Db} database
 */
const seedDuplicates = async (database) => {
  const { buildOrganisationHolding } = createOrganisationBuilders()
  const accredited = buildOrganisationHolding({
    organisationId: new ObjectId().toHexString(),
    registrationId: new ObjectId().toHexString(),
    accreditationId: new ObjectId().toHexString(),
    registrationNumber: 'R26SR500101',
    accreditationNumber: 'A26SR500101'
  })
  const registeredOnly = buildOrganisationHolding({
    organisationId: new ObjectId().toHexString(),
    registrationId: new ObjectId().toHexString(),
    accreditationId: new ObjectId().toHexString(),
    registrationNumber: 'R26SR500202',
    accreditationNumber: 'A26SR500202'
  })
  const organisations = (await createOrganisationsRepository(database))()
  await organisations.insert(accredited)
  await organisations.insert(registeredOnly)

  const accreditedLedger = {
    organisationNumber: accredited.organisationNumber,
    registrationNumber: accredited.registrations[0].registrationNumber,
    accreditationNumber: accredited.accreditations[0].accreditationNumber,
    year: 2026
  }
  const registeredOnlyLedger = {
    organisationNumber: registeredOnly.organisationNumber,
    registrationNumber: registeredOnly.registrations[0].registrationNumber,
    accreditationNumber: null,
    year: 2026
  }
  const unstoredLedger = {
    organisationNumber: '599999',
    registrationNumber: 'R26SR599999',
    accreditationNumber: 'A26SR599999',
    year: 2026
  }

  const summaryLogs = (
    await createSummaryLogsRepository(database, {
      s3Client: partialMock({}),
      preSignedUrlExpiry: 60
    })
  )(logger)
  const submit = (
    /** @type {object} */ ledgerId,
    /** @type {string} */ fileId,
    /** @type {string} */ submittedAt
  ) =>
    summaryLogs.insert(
      toSummaryLogId(`log-${fileId}`),
      summaryLogFactory.submitted({
        ...ledgerId,
        file: { id: fileId },
        submittedAt
      })
    )
  await submit(accreditedLedger, 'file-a-1', '2026-02-01T09:00:00.000Z')
  await submit(accreditedLedger, 'file-a-2', '2026-03-01T09:00:00.000Z')
  await submit(registeredOnlyLedger, 'file-b-1', '2026-04-01T09:00:00.000Z')

  await database.collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME).insertMany([
    rowState(accreditedLedger, '2026-02-01T09:00:00Z', {
      rowId: 'a-1',
      data: receivedInJanuary(10.57),
      classification: LIVE,
      summaryLogIds: ['file-a-1', 'file-a-2']
    }),
    rowState(accreditedLedger, '2026-07-08T03:00:00Z', {
      rowId: 'a-1',
      data: receivedInJanuary(10.57),
      classification: BACKFILLED,
      summaryLogIds: ['file-a-1']
    }),
    rowState(accreditedLedger, '2026-03-01T09:00:00Z', {
      rowId: 'a-3',
      data: receivedOn('2026-03-10', 0.75),
      classification: LIVE,
      summaryLogIds: ['file-a-2']
    }),
    rowState(accreditedLedger, '2026-07-08T01:00:00Z', {
      rowId: 'a-3',
      data: receivedOn('2026-03-10', 0.75),
      classification: BACKFILLED,
      summaryLogIds: ['file-a-2']
    }),
    rowState(registeredOnlyLedger, '2026-04-01T09:00:00Z', {
      processingType: 'REPROCESSOR_REGISTERED_ONLY',
      rowId: 'b-1',
      data: receivedInFebruary(4.31),
      classification: BACKFILLED,
      summaryLogIds: ['file-b-1']
    }),
    rowState(registeredOnlyLedger, '2026-07-09T01:00:00Z', {
      processingType: 'REPROCESSOR_REGISTERED_ONLY',
      rowId: 'b-1',
      data: receivedInFebruary(6.29),
      classification: BACKFILLED,
      summaryLogIds: ['file-b-1']
    }),
    rowState(registeredOnlyLedger, '2026-04-01T09:00:00Z', {
      processingType: 'REPROCESSOR_REGISTERED_ONLY',
      rowId: 'b-2',
      data: receivedInFebruary(2.5),
      classification: LIVE,
      summaryLogIds: ['file-b-1']
    }),
    rowState(registeredOnlyLedger, '2026-07-09T01:30:00Z', {
      processingType: 'REPROCESSOR_REGISTERED_ONLY',
      rowId: 'b-2',
      data: receivedInFebruary(2.5, 'Acme Polymers'),
      classification: BACKFILLED,
      summaryLogIds: ['file-b-1']
    }),
    rowState(unstoredLedger, '2026-01-10T09:00:00Z', {
      rowId: 'c-1',
      data: receivedInJanuary(3.12),
      classification: LIVE,
      summaryLogIds: ['file-c-1']
    }),
    rowState(unstoredLedger, '2026-07-08T02:00:00Z', {
      rowId: 'c-1',
      data: receivedInJanuary(3.12),
      classification: BACKFILLED,
      summaryLogIds: ['file-c-1']
    }),
    rowState(unstoredLedger, '2026-02-12T09:00:00Z', {
      rowId: 'c-2',
      data: receivedOn('2026-02-10', 1.25),
      classification: LIVE,
      summaryLogIds: ['file-c-1']
    }),
    rowState(unstoredLedger, '2026-07-08T02:00:00Z', {
      rowId: 'c-2',
      data: receivedOn('2026-02-10', 1.25),
      classification: BACKFILLED,
      summaryLogIds: ['file-c-1']
    })
  ])

  const reports = (await createReportsRepository(database))()
  const createReport = async (/** @type {object} */ overrides) =>
    (await reports.createReport(buildCreateReportParams(overrides))).id
  const moveTo = (
    /** @type {string} */ reportId,
    /** @type {number} */ version,
    /** @type {ReportStatus} */ status,
    /** @type {string} */ slot
  ) =>
    reports.updateReportStatus({
      reportId,
      version,
      status,
      slot,
      changedBy: DEFAULT_CHANGED_BY,
      ...(status === REPORT_STATUS.SUBMITTED && {
        submissionDeclaredBy: 'Test Declarer'
      })
    })
  const submitReport = async (/** @type {string} */ reportId) => {
    await moveTo(
      reportId,
      1,
      REPORT_STATUS.READY_TO_SUBMIT,
      REPORT_STATUS_SLOT.READY
    )
    await moveTo(
      reportId,
      2,
      REPORT_STATUS.SUBMITTED,
      REPORT_STATUS_SLOT.SUBMITTED
    )
    return reportId
  }
  const unsubmitReport = (/** @type {string} */ reportId) =>
    moveTo(
      reportId,
      3,
      REPORT_STATUS.READY_TO_SUBMIT,
      REPORT_STATUS_SLOT.UNSUBMITTED
    )
  const monthlyReport = (
    /** @type {{ organisationNumber: string, registrationNumber: string | null, accreditationNumber: string | null }} */ ledgerId,
    /** @type {number} */ period,
    /** @type {string} */ fileId,
    /** @type {number} */ totalTonnageReceived,
    submissionNumber = 1
  ) =>
    createReport({
      organisationNumber: ledgerId.organisationNumber,
      registrationNumber: ledgerId.registrationNumber,
      accreditationNumber: ledgerId.accreditationNumber,
      year: 2026,
      submissionNumber,
      cadence: 'monthly',
      period,
      startDate: `2026-0${period}-01`,
      endDate: `2026-0${period}-28`,
      dueDate: `2026-0${period + 1}-20`,
      wasteProcessingType: WASTE_PROCESSING_TYPE.REPROCESSOR,
      source: { summaryLogId: fileId, lastUploadedAt: null },
      recyclingActivity: {
        suppliers: [],
        totalTonnageReceived,
        tonnageRecycled: null,
        tonnageNotRecycled: null
      }
    })
  const supersededReport = await submitReport(
    await monthlyReport(accreditedLedger, 1, 'file-a-1', 21.14)
  )
  const currentReport = await submitReport(
    await monthlyReport(accreditedLedger, 1, 'file-a-1', 21.14, 2)
  )
  const draftReport = await monthlyReport(
    accreditedLedger,
    1,
    'file-a-1',
    21.14,
    3
  )
  const unaffectedReport = await monthlyReport(
    accreditedLedger,
    2,
    'file-a-1',
    0
  )
  const legacyReport = await monthlyReport(accreditedLedger, 3, 'file-a-2', 0)
  await reportsCollection(database).updateOne(
    { id: legacyReport },
    { $unset: { wasteProcessingType: '' } }
  )
  const unsubmittedReport = await submitReport(
    await monthlyReport(unstoredLedger, 1, 'file-c-1', 6.24)
  )
  await unsubmitReport(unsubmittedReport)
  const oneRecordPerRowReport = await monthlyReport(
    unstoredLedger,
    2,
    'file-c-1',
    1.25
  )
  const mismatchedReport = await monthlyReport(
    unstoredLedger,
    3,
    'file-c-1',
    5.5
  )
  const undeterminedReport = await createReport({
    organisationNumber: registeredOnlyLedger.organisationNumber,
    registrationNumber: registeredOnlyLedger.registrationNumber,
    accreditationNumber: null,
    year: 2026,
    cadence: 'quarterly',
    period: 1,
    startDate: '2026-01-01',
    endDate: '2026-03-31',
    dueDate: '2026-04-20',
    wasteProcessingType: WASTE_PROCESSING_TYPE.REPROCESSOR,
    source: { summaryLogId: 'file-b-1', lastUploadedAt: null }
  })

  return {
    accredited,
    registeredOnly,
    unstoredLedger,
    supersededReport,
    currentReport,
    draftReport,
    unaffectedReport,
    undeterminedReport,
    unsubmittedReport,
    oneRecordPerRowReport,
    mismatchedReport,
    legacyReport
  }
}

/** @param {Db} database */
const startServer = async (database) => {
  const server = Hapi.server()
  server.decorate('server', 'logger', logger)
  await server.register(databaseProvider(database))
  await server.register([
    mongoSummaryLogsRepositoryPlugin,
    mongoReportsRepositoryPlugin,
    mongoSummaryLogRowStatesRepositoryPlugin,
    measurementPlugin
  ])
  await server.start()
  return server
}

const LINE_PREFIX = 'Duplicate row states, '
const LAST_LINE_PREFIX = `${LINE_PREFIX}reports never submitted:`

/**
 * @param {string} prefix
 * @param {number} received
 */
const receivedTonnage = (prefix, received) =>
  [
    `${prefix}TonnageReceived=${received}`,
    `${prefix}TonnageExported=0`,
    `${prefix}TonnageReceivedNotExported=0`,
    `${prefix}TonnageRefusedOrStopped=0`,
    `${prefix}TonnageRepatriated=0`,
    `${prefix}TonnageSentOn=0`
  ].join(' ')

/**
 * @param {string} label
 * @param {string} submission
 * @param {{ reports?: number, overstated?: number, undetermined?: number, received?: number }} totals
 */
const submissionLine = (
  label,
  submission,
  { reports = 0, overstated = 0, undetermined = 0, received = 0 }
) =>
  [
    `${LINE_PREFIX}${label}:`,
    `${submission}Reports=${reports}`,
    `${submission}Overstated=${overstated}`,
    `${submission}Undetermined=${undetermined}`,
    receivedTonnage(submission, received)
  ].join(' ')

/** Every line the measurement logged, once its last line is out. */
const loggedMessages = async () => {
  await vi.waitFor(
    () =>
      expect(
        vi
          .mocked(logger.info)
          .mock.calls.some(([{ message }]) =>
            String(message).startsWith(LAST_LINE_PREFIX)
          )
      ).toBe(true),
    { timeout: 5000 }
  )
  return vi
    .mocked(logger.info)
    .mock.calls.map(([{ message }]) => String(message))
    .filter((message) => message.startsWith(LINE_PREFIX))
}

/**
 * Every argument of every logger call, as text, with the tonnage totals taken
 * off the measurement's lines.
 */
const everythingLogged = () =>
  [logger.info, logger.warn, logger.error]
    .flatMap((log) => vi.mocked(log).mock.calls)
    .flat()
    .map((argument) => {
      const text = JSON.stringify(argument)
      return text.includes(LINE_PREFIX)
        ? text.replaceAll(/\w+Tonnage\w+=[\d.]+/g, '')
        : text
    })
    .join('\n')

describe('duplicateRowImpactPlugin (integration)', () => {
  /** @type {Server | undefined} */
  let server

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(async () => {
    await server?.stop()
  })

  it('logs lines of zeros when no row holds two states', async ({
    database
  }) => {
    server = await startServer(database)

    expect(await loggedMessages()).toEqual([
      [
        `${LINE_PREFIX}overall: none found allDuplicatesListed=yes summaryLogs=0 ledgers=0 organisations=0 duplicatedRows=0 stillLatest=0 rowsWithoutLiveState=0 differingFields=none extraStatesWrittenFrom=none extraStatesWrittenTo=none reports=0 overstatedReports=0 undeterminedReports=0`,
        receivedTonnage('stillLatestExtra', 0)
      ].join(' '),
      submissionLine(
        'reports of the current submission',
        'currentSubmission',
        {}
      ),
      submissionLine(
        'reports of an earlier submission',
        'earlierSubmission',
        {}
      ),
      submissionLine('reports never submitted', 'neverSubmitted', {})
    ])
  })

  it('logs counts and tonnage totals on an overall line and a short line per submission group', async ({
    database
  }) => {
    await seedDuplicates(database)

    server = await startServer(database)

    const messages = await loggedMessages()
    expect(messages).toEqual([
      [
        `${LINE_PREFIX}overall: allDuplicatesListed=yes`,
        'summaryLogs=4 ledgers=3 organisations=3',
        'duplicatedRows=6 stillLatest=2 rowsWithoutLiveState=1',
        'differingFields=classification.reasons:5,data.SUPPLIER_NAME:1,data.TONNAGE_RECEIVED_FOR_RECYCLING:1',
        'extraStatesWrittenFrom=2026-07-08T01:00:00.000Z extraStatesWrittenTo=2026-07-09T01:30:00.000Z',
        'reports=9 overstatedReports=4 undeterminedReports=3',
        receivedTonnage('stillLatestExtra', 3.25)
      ].join(' '),
      submissionLine('reports of the current submission', 'currentSubmission', {
        reports: 1,
        overstated: 1,
        received: 10.57
      }),
      submissionLine('reports of an earlier submission', 'earlierSubmission', {
        reports: 2,
        overstated: 2,
        received: 13.69
      }),
      submissionLine('reports never submitted', 'neverSubmitted', {
        reports: 6,
        overstated: 1,
        undetermined: 3,
        received: 10.57
      })
    ])
    for (const message of messages) {
      expect(message.length).toBeLessThan(1000)
    }
  })

  it('logs no seeded name, number, field value or figure beyond the overstated tonnage totals', async ({
    database
  }) => {
    const { accredited, registeredOnly, unstoredLedger } =
      await seedDuplicates(database)

    server = await startServer(database)

    await loggedMessages()
    const logged = everythingLogged()
    const seededValues = [
      ...[accredited, registeredOnly].flatMap((organisation) => [
        organisation.organisationNumber,
        organisation.companyDetails.name,
        organisation.registrations[0].registrationNumber,
        organisation.accreditations[0].accreditationNumber
      ]),
      unstoredLedger.organisationNumber,
      unstoredLedger.registrationNumber,
      unstoredLedger.accreditationNumber,
      'Acme',
      '2026-01-15',
      '2026-02-01',
      '2026-02-10',
      '2026-03-10',
      '1.25',
      '0.75',
      'Test Declarer',
      '10.57',
      '3.12',
      '6.24',
      '21.14',
      '4.31',
      '6.29',
      '2.5',
      '5.5'
    ]
    for (const value of seededValues) {
      expect(logged).not.toContain(String(value))
    }
  })
})
