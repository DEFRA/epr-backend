import { describe, beforeEach, expect, it as unitIt } from 'vitest'
import { StatusCodes } from 'http-status-codes'
import { ObjectId } from 'mongodb'

import { it } from '#vite/fixtures/server-with-real-db.js'
import { createTestServer } from '#test/create-test-server.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { entraIdMockAuthTokens } from '#vite/helpers/create-entra-id-test-tokens.js'
import { PROCESSING_TYPES } from '#domain/summary-logs/meta-fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { MATERIAL, WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { toSummaryLogFileId } from '#domain/summary-logs/ids.js'
import { toYear } from '#common/helpers/dates/year.js'
import {
  buildReadExporterRegistration,
  buildReadOrganisation,
  createInMemoryOrganisationReadRepository
} from '#organisation-read-model/test-support.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'
import {
  SUMMARY_LOG_ROW_STATES_COLLECTION_NAME,
  buildSummaryLogRowStateEntry,
  createInMemorySummaryLogRowStatesRepository,
  createInMemoryTonnageQuery
} from '#waste-records/test-support.js'
import {
  buildLedgerEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { WASTE_BALANCE_EVENTS_COLLECTION_NAME } from '#waste-balances/repository/ledger-mongodb.js'
import { LEDGER_EVENT_KIND } from '#waste-balances/repository/ledger-schema.js'
import { tonnageMonitoringPath } from './get.js'

/** @import { Db } from 'mongodb' */
/** @import { TestServerWithRealDb } from '#vite/fixtures/server-with-real-db.js' */

const ORGANISATIONS_COLLECTION = 'epr-organisations'
const { validToken } = entraIdMockAuthTokens

const orgId = '507f1f77bcf86cd799439011'
const orgNumber = 500001
const regId = 'REG-001'
const regNumber = `R-${regId}`
const summaryLogId = 'sl-REG-001'

const approvedStatusHistory = [
  { status: 'approved', updatedAt: new Date('2026-01-01T00:00:00.000Z') }
]
const contact = { email: 'contact@example.com', fullName: 'A Contact' }

/** @param {Db} db */
const seedOrganisation = (db) =>
  db.collection(ORGANISATIONS_COLLECTION).insertOne({
    _id: new ObjectId(orgId),
    orgId: orgNumber,
    companyDetails: { name: 'Acme Exporting' },
    statusHistory: approvedStatusHistory,
    submittedToRegulator: 'ea',
    submitterContactDetails: contact,
    users: [],
    version: 1,
    accreditations: [],
    registrations: [
      {
        id: regId,
        registrationNumber: regNumber,
        wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER,
        material: MATERIAL.PLASTIC,
        statusHistory: approvedStatusHistory,
        validFrom: '2026-01-01',
        submittedToRegulator: 'ea',
        applicationContactDetails: contact,
        submitterContactDetails: contact,
        approvedPersons: []
      }
    ]
  })

/**
 * @param {Db} db
 * @param {number} tonnage
 * @param {string} dateOfExport
 */
const seedExporterRow = (db, tonnage, dateOfExport) =>
  db.collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME).insertOne({
    organisationNumber: String(orgNumber),
    registrationNumber: regNumber,
    accreditationNumber: null,
    rowId: 'row-1',
    wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
    processingType: PROCESSING_TYPES.EXPORTER,
    data: {
      TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: tonnage,
      DATE_OF_EXPORT: dateOfExport
    },
    classification: {
      outcome: WASTE_BALANCE_OUTCOME.INCLUDED,
      reasons: [],
      transactionAmount: 0
    },
    summaryLogIds: [summaryLogId]
  })

/** @param {Db} db */
const seedSubmittedSummaryLog = (db) =>
  db.collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME).insertOne({
    organisationNumber: String(orgNumber),
    registrationNumber: regNumber,
    accreditationNumber: null,
    year: 2026,
    number: 1,
    kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
    payload: { summaryLogId, creditTotal: 0 }
  })

describe(`GET ${tonnageMonitoringPath} (integration)`, () => {
  setupAuthContext()

  beforeEach(
    async (/** @type {{ server: TestServerWithRealDb }} */ { server }) => {
      await server.db.collection(ORGANISATIONS_COLLECTION).deleteMany({})
      await server.db
        .collection(SUMMARY_LOG_ROW_STATES_COLLECTION_NAME)
        .deleteMany({})
      await server.db
        .collection(WASTE_BALANCE_EVENTS_COLLECTION_NAME)
        .deleteMany({})
    }
  )

  it('aggregates seeded tonnage via the real db and ledger repository', async ({
    server
  }) => {
    await seedOrganisation(server.db)
    await seedExporterRow(server.db, 100, '2026-01-15')
    await seedSubmittedSummaryLog(server.db)

    const response = await server.inject({
      method: 'GET',
      url: tonnageMonitoringPath.replace('{year}', '2026'),
      headers: { Authorization: `Bearer ${validToken}` }
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const payload = JSON.parse(response.payload)

    expect(payload.total).toBe(100)
    expect(payload.materials).toContainEqual({
      material: MATERIAL.PLASTIC,
      year: 2026,
      type: 'Exporter',
      months: expect.arrayContaining([{ month: 'Jan', tonnage: 100 }])
    })
  })
})

const inMemoryAdaptersOfTheTest = () => {
  const summaryLogRowStatesRepository =
    createInMemorySummaryLogRowStatesRepository()()
  return {
    summaryLogRowStatesRepository,
    tonnageQuery: createInMemoryTonnageQuery(summaryLogRowStatesRepository)
  }
}

describe(`GET ${tonnageMonitoringPath} (in memory)`, () => {
  setupAuthContext()

  unitIt.for([
    { source: 'the test server registers', adapters: () => ({}) },
    { source: 'a test passes in', adapters: inMemoryAdaptersOfTheTest }
  ])(
    'aggregates row states through the tonnage query $source',
    async ({ adapters }) => {
      const ledgerId = {
        organisationNumber: toOrganisationNumber(String(orgNumber)),
        registrationNumber: toRegistrationNumber(regNumber),
        accreditationNumber: null,
        year: toYear(2026)
      }
      const server = await createTestServer({
        repositories: {
          ...adapters(),
          organisationReadRepository: createInMemoryOrganisationReadRepository([
            buildReadOrganisation({
              organisationNumber: ledgerId.organisationNumber,
              registrations: {
                [ledgerId.registrationNumber]: buildReadExporterRegistration()
              }
            })
          ])(),
          ledgerRepository: createInMemoryLedgerRepository([
            buildLedgerEvent({
              ...ledgerId,
              payload: { summaryLogId, creditTotal: 0 }
            })
          ])()
        }
      })
      await server.app.summaryLogRowStatesRepository.upsertSummaryLogRowStates(
        ledgerId,
        [
          buildSummaryLogRowStateEntry({
            wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
            processingType: PROCESSING_TYPES.EXPORTER,
            data: {
              TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 100,
              DATE_OF_EXPORT: '2026-01-15'
            }
          })
        ],
        toSummaryLogFileId(summaryLogId)
      )

      const response = await server.inject({
        method: 'GET',
        url: tonnageMonitoringPath.replace('{year}', '2026'),
        headers: { Authorization: `Bearer ${validToken}` }
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(JSON.parse(response.payload).total).toBe(100)
    }
  )
})
