import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { http, HttpResponse } from 'msw'
import { ObjectId } from 'mongodb'

import { createInMemoryUploadsRepository } from '#adapters/repositories/uploads/inmemory.js'
import { createInMemorySummaryLogExtractor } from '#summary-logs/application/extractor-inmemory.js'
import { createSummaryLogsValidator } from '#summary-logs/application/validate.js'
import { createReportsService } from '#reports/index.js'
import { createInMemoryReportsRepository } from '#reports/test-support.js'
import { summaryLogRowStatesForLedger } from '#waste-records/index.js'
import {
  SUMMARY_LOG_STATUS,
  UPLOAD_STATUS
} from '#summary-logs/domain/status.js'
import { createInMemorySummaryLogsRepository } from '#summary-logs/test-support.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/test-support.js'
import {
  createWasteBalanceService,
  latestSubmittedSummaryLog
} from '#waste-balances/index.js'
import { createInMemoryLedgerRepository } from '#waste-balances/test-support.js'
import { createMockLogger } from '#test/mock-logger.js'
import { createTestServer } from '#test/create-test-server.js'
import { createInMemoryOrganisationReadRepository } from '#organisation-read-model/test-support.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import {
  asOperator,
  buildGetUrl,
  buildPostUrl,
  buildSubmitUrl,
  createTestSubmitterWorker,
  createUploadPayload,
  pollForValidation,
  pollWhileStatus,
  servedTestReadOrganisation,
  TEST_ORGANISATION_NUMBER,
  TEST_REGISTRATION_NUMBER,
  UPLOAD_YEAR
} from './integration-test-helpers.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import { keepTheClockIn2026 } from './clock-test-helpers.js'

describe('Repeated uploads of identical data', () => {
  keepTheClockIn2026()

  let organisationId
  let registrationId

  const { getServer } = setupAuthContext()

  beforeEach(() => {
    organisationId = new ObjectId().toString()
    registrationId = new ObjectId().toString()

    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:year/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
  })

  describe('when the same data is uploaded and submitted twice', () => {
    const firstSummaryLogId = 'summary-log-first-upload'
    const secondSummaryLogId = 'summary-log-second-upload'
    const firstFileId = 'file-first-upload'
    const secondFileId = 'file-second-upload'

    let server
    let summaryLogRowStatesRepository
    let ledgerRepository
    let secondUploadResponse

    beforeEach(async () => {
      const mockLogger = createMockLogger()

      const laggingStores = createLaggingStores()
      const summaryLogsRepositoryFactory =
        createInMemorySummaryLogsRepository(laggingStores)
      const summaryLogsRepository = summaryLogsRepositoryFactory(mockLogger)
      const uploadsRepository = createInMemoryUploadsRepository()

      // Define shared metadata and headers
      const sharedMeta = {
        REGISTRATION_NUMBER: {
          value: TEST_REGISTRATION_NUMBER,
          location: { sheet: 'Data', row: 1, column: 'B' }
        },
        PROCESSING_TYPE: {
          value: 'REPROCESSOR_INPUT',
          location: { sheet: 'Data', row: 2, column: 'B' }
        },
        MATERIAL: {
          value: 'Glass_remelt',
          location: { sheet: 'Data', row: 3, column: 'B' }
        },
        TEMPLATE_VERSION: {
          value: 5,
          location: { sheet: 'Data', row: 4, column: 'B' }
        },
        ACCREDITATION_NUMBER: {
          value: 'ACC-2026-001',
          location: { sheet: 'Data', row: 5, column: 'B' }
        }
      }

      const sharedHeaders = [
        'ROW_ID',
        'DATE_RECEIVED_FOR_REPROCESSING',
        'EWC_CODE',
        'DESCRIPTION_WASTE',
        'WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE',
        'GROSS_WEIGHT',
        'TARE_WEIGHT',
        'PALLET_WEIGHT',
        'NET_WEIGHT',
        'BAILING_WIRE_PROTOCOL',
        'HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION',
        'WEIGHT_OF_NON_TARGET_MATERIALS',
        'RECYCLABLE_PROPORTION_PERCENTAGE',
        'TONNAGE_RECEIVED_FOR_RECYCLING',
        'SUPPLIER_NAME',
        'SUPPLIER_ADDRESS',
        'SUPPLIER_POSTCODE',
        'SUPPLIER_EMAIL',
        'SUPPLIER_PHONE_NUMBER',
        'ACTIVITIES_CARRIED_OUT_BY_SUPPLIER',
        'YOUR_REFERENCE',
        'WEIGHBRIDGE_TICKET',
        'CARRIER_NAME',
        'CBD_REG_NUMBER',
        'CARRIER_VEHICLE_REGISTRATION_NUMBER'
      ]

      // Identical data for both uploads - matching existing test pattern
      const sharedRows = [
        {
          rowNumber: 8,
          values: [
            1001,
            '2026-01-15',
            '03 03 08',
            'Glass - pre-sorted',
            'No',
            1000,
            100,
            50,
            850,
            'Yes',
            'Actual weight (100%)',
            50,
            0.85,
            678.98, // (850-50)*0.9985*0.85
            // Supplementary fields left empty
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            ''
          ]
        },
        {
          rowNumber: 9,
          values: [
            1002,
            '2026-01-16',
            '03 03 08',
            'Glass - pre-sorted',
            'No',
            900,
            90,
            45,
            765,
            'Yes',
            'Actual weight (100%)',
            45,
            0.85,
            611.082, // (765-45)*0.9985*0.85
            // Supplementary fields left empty
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            ''
          ]
        }
      ]

      const identicalUploadData = {
        RECEIVED_LOADS_FOR_REPROCESSING: {
          location: { sheet: 'Received', row: 7, column: 'A' },
          headers: sharedHeaders,
          rows: sharedRows
        }
      }

      // Both file IDs return identical data
      const summaryLogExtractor = createInMemorySummaryLogExtractor({
        [firstFileId]: { meta: sharedMeta, data: identicalUploadData },
        [secondFileId]: { meta: sharedMeta, data: identicalUploadData }
      })

      // Validate reads and submit writes the same latest-submitted row states,
      // so both paths must share one ledger and one row-state repository.
      ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
      summaryLogRowStatesRepository =
        createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()
      const organisationReadRepository =
        createInMemoryOrganisationReadRepository([
          servedTestReadOrganisation({
            wasteProcessingType: 'reprocessor',
            material: 'glass_re_melt',
            accreditationNumber: toAccreditationNumber('ACC-2026-001')
          })
        ])()
      const validateSummaryLog = createSummaryLogsValidator({
        summaryLogsRepository,
        organisationReadRepository,
        summaryLogRowStatesRepository,
        ledgerRepository,
        summaryLogExtractor,
        logger: mockLogger,
        reportsService: createReportsService(
          createInMemoryReportsRepository()()
        )
      })

      const summaryLogsWorker = createTestSubmitterWorker({
        logger: mockLogger,
        summaryLogsRepository,
        organisationReadRepository,
        ledgerRepository,
        wasteBalanceService: createWasteBalanceService(ledgerRepository),
        reportsService: createReportsService(
          createInMemoryReportsRepository()()
        ),
        validateSummaryLog
      })

      server = await createTestServer({
        laggingStores,
        repositories: {
          summaryLogsRepository: summaryLogsRepositoryFactory,
          uploadsRepository,
          organisationReadRepository: () => organisationReadRepository
        },
        workers: {
          summaryLogsWorker
        }
      })

      // === First upload: upload, validate, submit ===
      await server.inject({
        method: 'POST',
        url: buildPostUrl(firstSummaryLogId),
        payload: createUploadPayload(
          organisationId,
          registrationId,
          UPLOAD_STATUS.COMPLETE,
          firstFileId,
          'waste-data.xlsx'
        )
      })

      await pollForValidation(server, firstSummaryLogId)

      await server.inject({
        method: 'POST',
        url: buildSubmitUrl(firstSummaryLogId),
        ...asOperator()
      })

      await pollWhileStatus(server, firstSummaryLogId, {
        waitWhile: SUMMARY_LOG_STATUS.SUBMITTING
      })

      // === Second upload: upload the same data again ===
      secondUploadResponse = await server.inject({
        method: 'POST',
        url: buildPostUrl(secondSummaryLogId),
        payload: createUploadPayload(
          organisationId,
          registrationId,
          UPLOAD_STATUS.COMPLETE,
          secondFileId,
          'waste-data.xlsx'
        )
      })

      await pollForValidation(server, secondSummaryLogId)
    })

    it('should accept the second upload', () => {
      expect(secondUploadResponse.statusCode).toBe(202)
    })

    it('should classify all loads as unchanged on second upload', async () => {
      const response = await server.inject({
        method: 'GET',
        url: buildGetUrl(secondSummaryLogId),
        ...asOperator()
      })

      expect(response.statusCode).toBe(200)
      const payload = JSON.parse(response.payload)

      // Check no validation failures first - will show issues if any
      expect(payload.validation?.failures ?? []).toEqual([])
      expect(payload.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)

      // No loads should be added or adjusted
      expect(payload.loads.added.valid.count).toBe(0)
      expect(payload.loads.added.invalid.count).toBe(0)
      expect(payload.loads.adjusted.valid.count).toBe(0)
      expect(payload.loads.adjusted.invalid.count).toBe(0)

      // All loads should be unchanged
      const totalUnchanged =
        payload.loads.unchanged.valid.count +
        payload.loads.unchanged.invalid.count
      expect(totalUnchanged).toBeGreaterThan(0)
    })

    it(
      'does not duplicate committed row states on a repeated identical submission',
      { timeout: 60000 },
      async () => {
        const ledgerId = {
          organisationNumber: TEST_ORGANISATION_NUMBER,
          registrationNumber: TEST_REGISTRATION_NUMBER,
          accreditationNumber: toAccreditationNumber('ACC-2026-001'),
          year: UPLOAD_YEAR
        }

        const committedBefore = await summaryLogRowStatesForLedger({
          ...ledgerId,
          ledgerRepository,
          latestSubmittedSummaryLog,
          summaryLogRowStatesRepository
        })

        await server.inject({
          method: 'POST',
          url: buildSubmitUrl(secondSummaryLogId),
          ...asOperator()
        })

        await pollWhileStatus(server, secondSummaryLogId, {
          waitWhile: SUMMARY_LOG_STATUS.SUBMITTING
        })

        const committedAfter = await summaryLogRowStatesForLedger({
          ...ledgerId,
          ledgerRepository,
          latestSubmittedSummaryLog,
          summaryLogRowStatesRepository
        })

        const rowIdsBefore = committedBefore.map((state) => state.rowId).sort()
        const rowIdsAfter = committedAfter.map((state) => state.rowId).sort()

        expect(rowIdsBefore.length).toBeGreaterThan(0)
        expect(rowIdsAfter).toEqual(rowIdsBefore)
        expect(new Set(rowIdsAfter).size).toBe(rowIdsAfter.length)
      }
    )
  })
})
