import { http, HttpResponse } from 'msw'

import {
  SUMMARY_LOG_STATUS,
  UPLOAD_STATUS
} from '#summary-logs/domain/status.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'

import {
  asOperator,
  buildGetUrl,
  buildPostUrl,
  buildSubmitUrl,
  createUploadPayload,
  getWasteBalance,
  pollForValidation,
  pollWhileStatus,
  setupWasteBalanceIntegrationEnvironment,
  createWasteBalanceMeta,
  createReprocessorReceivedRowValues,
  createReprocessorSentOnRowValues,
  createReprocessedRowValues,
  REPROCESSED_LOADS_HEADERS,
  REPROCESSOR_RECEIVED_HEADERS,
  REPROCESSOR_SENT_ON_HEADERS
} from './integration-test-helpers.js'
import { keepTheClockIn2026 } from './clock-test-helpers.js'

describe('Submission and placeholder tests (Reprocessor Input)', () => {
  keepTheClockIn2026()

  const { getServer } = setupAuthContext()

  beforeEach(() => {
    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
  })

  describe('submitting a validated summary log', () => {
    const summaryLogId = 'summary-submit-test-repro'
    const fileId = 'file-submit-repro-123'
    const filename = 'waste-data-repro.xlsx'

    const sharedMeta = createWasteBalanceMeta('REPROCESSOR_INPUT')

    const createUploadData = (
      receivedRows = [],
      sentOnRows = [],
      reprocessedRows = []
    ) => ({
      RECEIVED_LOADS_FOR_REPROCESSING: {
        location: { sheet: 'Received', row: 7, column: 'A' },
        headers: REPROCESSOR_RECEIVED_HEADERS,
        rows: receivedRows.map((row, index) => ({
          rowNumber: 8 + index,
          values: createReprocessorReceivedRowValues(row)
        }))
      },
      SENT_ON_LOADS: {
        location: { sheet: 'Sent', row: 7, column: 'A' },
        headers: REPROCESSOR_SENT_ON_HEADERS,
        rows: sentOnRows.map((row, index) => ({
          rowNumber: 8 + index,
          values: createReprocessorSentOnRowValues(row)
        }))
      },
      REPROCESSED_LOADS: {
        location: { sheet: 'Reprocessed', row: 7, column: 'A' },
        headers: REPROCESSED_LOADS_HEADERS,
        rows: reprocessedRows.map((row, index) => ({
          rowNumber: 8 + index,
          values: createReprocessedRowValues(row)
        }))
      }
    })

    const uploadAndValidate = async (
      env,
      summaryLogId,
      fileId,
      filename,
      uploadData
    ) => {
      const { server, fileDataMap, organisationId, registrationId } = env

      fileDataMap[fileId] = { meta: sharedMeta, data: uploadData }

      await server.inject({
        method: 'POST',
        url: buildPostUrl(summaryLogId),
        payload: createUploadPayload(
          organisationId,
          registrationId,
          UPLOAD_STATUS.COMPLETE,
          fileId,
          filename
        )
      })

      await pollForValidation(server, summaryLogId)

      return server.inject({
        method: 'GET',
        url: buildGetUrl(summaryLogId),
        ...asOperator()
      })
    }

    const submitAndPoll = async (env, summaryLogId) => {
      const { server } = env

      await server.inject({
        method: 'POST',
        url: buildSubmitUrl(summaryLogId),
        ...asOperator()
      })

      return pollWhileStatus(server, summaryLogId, {
        waitWhile: SUMMARY_LOG_STATUS.SUBMITTING
      })
    }

    const performSubmission = async (
      env,
      summaryLogId,
      fileId,
      filename,
      uploadData
    ) => {
      await uploadAndValidate(env, summaryLogId, fileId, filename, uploadData)
      await submitAndPoll(env, summaryLogId)
    }

    it('should update waste balance with credits from received loads', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      const uploadData = createUploadData([
        { rowId: 1001, tonnageReceived: 100 },
        {
          rowId: 1002,
          tonnageReceived: 200,
          dateReceived: '2026-01-16T00:00:00.000Z'
        }
      ])

      await performSubmission(env, summaryLogId, fileId, filename, uploadData)

      const balance = await getWasteBalance(env)

      // 100 + 200 = 300
      expect(balance.amount).toBe(300)
      expect(balance.availableAmount).toBe(300)
    })

    it('should update waste balance with debits from sent on loads', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      const uploadData = createUploadData(
        [{ rowId: 1001, tonnageReceived: 500 }], // Initial credit to allow debits
        [
          {
            rowId: 5001,
            tonnageSent: 100,
            dateLeft: '2026-01-20T00:00:00.000Z'
          }
        ]
      )

      await performSubmission(env, summaryLogId, fileId, filename, uploadData)

      const balance = await getWasteBalance(env)

      // 500 (credit) - 100 (debit) = 400
      expect(balance.amount).toBe(400)
      expect(balance.availableAmount).toBe(400)
    })

    it('should not create credit transaction if PRN was issued on received load', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      const uploadData = createUploadData([
        { rowId: 1001, tonnageReceived: 100, prnIssued: 'Yes' },
        { rowId: 1002, tonnageReceived: 200, prnIssued: 'No' }
      ])

      await performSubmission(
        env,
        'summary-prn-check',
        'file-prn-check',
        'waste-data-prn.xlsx',
        uploadData
      )

      const balance = await getWasteBalance(env)

      expect(balance.amount).toBe(200)
    })

    it('should compute correct balance when RECEIVED and SENT_ON rows share a rowId', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      // RECEIVED requires rowId >= 1000; SENT_ON requires rowId >= 5000.
      // The minimums are floors, not walls — a single value >= 5000 satisfies
      // both, so a real upload can legitimately present the same rowId
      // across the two tables.
      const sharedRowId = 5001

      const uploadData = createUploadData(
        [{ rowId: sharedRowId, tonnageReceived: 500 }],
        [
          {
            rowId: sharedRowId,
            tonnageSent: 100,
            dateLeft: '2026-01-20T00:00:00.000Z'
          }
        ]
      )

      await performSubmission(env, summaryLogId, fileId, filename, uploadData)

      const balance = await getWasteBalance(env)

      // 500 (credit from RECEIVED) - 100 (debit from SENT_ON) = 400.
      // Regression guard: colliding rowIds across the two tables must not
      // conflate. The credit and debit differ in magnitude, so a dropped or
      // merged row would not tally to 400.
      expect(balance).toBeDefined()
      expect(balance.amount).toBe(400)
      expect(balance.availableAmount).toBe(400)
    })

    it('should not create transaction for received load outside accreditation period', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      const uploadData = createUploadData([
        {
          rowId: 1001,
          tonnageReceived: 100,
          dateReceived: '2025-12-31T00:00:00.000Z' // Before 2026-01-01
        },
        {
          rowId: 1002,
          tonnageReceived: 200,
          dateReceived: '2026-01-01T00:00:00.000Z' // On start date
        }
      ])

      await performSubmission(
        env,
        'summary-date-check',
        'file-date-check',
        'waste-data-date.xlsx',
        uploadData
      )

      const balance = await getWasteBalance(env)

      expect(balance.amount).toBe(200)
    })

    it('should not create transaction for sent on load outside accreditation period', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      const uploadData = createUploadData(
        [{ rowId: 1001, tonnageReceived: 500 }], // Initial credit
        [
          {
            rowId: 5001,
            tonnageSent: 100,
            dateLeft: '2025-12-31T00:00:00.000Z' // Before period
          },
          {
            rowId: 5002,
            tonnageSent: 50,
            dateLeft: '2026-01-01T00:00:00.000Z' // In period
          }
        ]
      )

      await performSubmission(
        env,
        'summary-sent-date-check',
        'file-sent-date-check',
        'waste-data-sent-date.xlsx',
        uploadData
      )

      const balance = await getWasteBalance(env)

      // 500 (credit) - 50 (debit) = 450
      // Row 5001 should be ignored
      expect(balance.amount).toBe(450)
    })

    it('should handle revisions correctly (credit -> debit)', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      // First submission: Valid credit
      const firstUploadData = createUploadData([
        { rowId: 1001, tonnageReceived: 100, prnIssued: 'No' }
      ])

      await performSubmission(
        env,
        'summary-rev-1',
        'file-rev-1',
        'waste-data-v1.xlsx',
        firstUploadData
      )

      let balance = await getWasteBalance(env)
      expect(balance.amount).toBe(100)

      // Second submission: Revised to PRN Issued (should reverse credit)
      const secondUploadData = createUploadData([
        { rowId: 1001, tonnageReceived: 100, prnIssued: 'Yes' }
      ])

      await performSubmission(
        env,
        'summary-rev-2',
        'file-rev-2',
        'waste-data-v2.xlsx',
        secondUploadData
      )

      balance = await getWasteBalance(env)
      expect(balance.amount).toBe(0)
    })

    it('should not create transaction if mandatory fields are missing (AC01d)', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      const uploadData = createUploadData([
        {
          rowId: 1001,
          tonnageReceived: 100,
          ewcCode: '' // Missing mandatory field
        },
        {
          rowId: 1002,
          tonnageReceived: 200,
          ewcCode: '15 01 01' // All mandatory fields present
        }
      ])

      await performSubmission(
        env,
        'summary-mandatory-check',
        'file-mandatory-check',
        'waste-data-mandatory.xlsx',
        uploadData
      )

      const balance = await getWasteBalance(env)

      // Only row 1002 should contribute
      expect(balance.amount).toBe(200)
    })

    it('counts a received row with no date as invalid and excluded, beside dated rows on every sheet', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      const uploadData = createUploadData(
        [
          { rowId: 1000, tonnageReceived: 100, dateReceived: null },
          { rowId: 1001, tonnageReceived: 100 },
          {
            rowId: 1002,
            tonnageReceived: 100,
            ewcCode: null,
            supplierName: null
          }
        ],
        [{ rowId: 5000 }],
        [{ rowId: 4000 }]
      )

      const response = await uploadAndValidate(
        env,
        'summary-missing-date',
        'file-missing-date',
        'waste-data-missing-date.xlsx',
        uploadData
      )

      const { loads, loadsByReportingPeriod } = JSON.parse(response.payload)
      expect(loads.added).toEqual({
        valid: { count: 3, rowIds: ['1001', '4000', '5000'] },
        invalid: { count: 2, rowIds: ['1000', '1002'] },
        included: { count: 2, rowIds: ['1001', '5000'] },
        excluded: { count: 2, rowIds: ['1000', '1002'] }
      })
      const { openPeriodLoads, closedPeriodLoads } = loadsByReportingPeriod
      expect(openPeriodLoads.added.balanceAffecting.count).toBe(2)
      expect(openPeriodLoads.added.nonBalanceAffecting.count).toBe(2)
      expect(openPeriodLoads.adjusted.balanceAffecting.count).toBe(0)
      expect(closedPeriodLoads.added.balanceAffecting.count).toBe(0)
      expect(closedPeriodLoads.adjusted.balanceAffecting.count).toBe(0)
    })

    it('should correctly calculate tonnage with bailing wire deduction (Requirement Note)', async () => {
      const env = await setupWasteBalanceIntegrationEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'input'
      })

      // (1000 gross - 100 tare - 50 pallet) = 850 net
      // 850 net * 0.9985 (bailing wire) = 848.725
      // Rounded to 2dp (half-up) = 848.73
      const uploadData = createUploadData([
        {
          rowId: 1001,
          grossWeight: 1000,
          tareWeight: 100,
          palletWeight: 50,
          netWeight: 850,
          bailingWire: 'Yes',
          nonTargetWeight: 0,
          recyclablePropPct: 1,
          tonnageReceived: 848.725
        }
      ])

      await performSubmission(
        env,
        'summary-bailing-check',
        'file-bailing-check',
        'waste-data-bailing.xlsx',
        uploadData
      )

      const balance = await getWasteBalance(env)

      expect(balance.amount).toBe(848.73)
    })
  })
})
