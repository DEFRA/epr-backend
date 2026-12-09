import { generateAllPeriodsForYear } from '#reports/domain/generate-reporting-periods.js'
import { toYear } from '#common/helpers/dates/year.js'
import { http, HttpResponse } from 'msw'
import { ObjectId } from 'mongodb'
import { StatusCodes } from 'http-status-codes'

import {
  SUMMARY_LOG_STATUS,
  UPLOAD_STATUS
} from '#domain/summary-logs/status.js'
import { createReportForPeriod } from '#reports/application/report-service.js'
import { cadenceAccreditationFor } from '#reports/domain/cadence.js'
import {
  REPORT_STATUS,
  REPORT_STATUS_SLOT
} from '#reports/domain/report-status.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { asSupport } from '#test/inject-auth.js'
import { assertPresent } from '#test/type-helpers.js'

import {
  asOperator,
  buildPostUrl,
  buildSubmitUrl,
  createExporterRowValues,
  createRegisteredOnlyMeta,
  createRegisteredOnlyReceivedRow,
  createReprocessorSentOnRowValues,
  createWasteBalanceMeta,
  EXPORTER_HEADERS,
  pollForValidation,
  pollWhileStatus,
  REPROCESSOR_SENT_ON_HEADERS,
  setupWasteBalanceIntegrationEnvironment,
  tableOf,
  TEST_ORGANISATION_NUMBER,
  TEST_REGISTRATION_NUMBER
} from './integration-test-helpers.js'

const TABLE_HEADER_ROW = 7
const FIRST_DATA_ROW = TABLE_HEADER_ROW + 1
const YEAR = toYear(2026)
const CHANGED_BY = { id: 'u1', name: 'Test User', position: 'Officer' }

const JANUARY = { cadence: 'monthly', period: 1 }
const FEBRUARY = { cadence: 'monthly', period: 2 }
const Q1 = { cadence: 'quarterly', period: 1 }

const RECEIVED_IN_JANUARY = '2026-01-15T00:00:00.000Z'
const EXPORTED_IN_JANUARY = '2026-01-26T00:00:00.000Z'
const IN_FEBRUARY = '2026-02-10T00:00:00.000Z'

describe('resubmission reasons: row differences by report section (from real uploads)', () => {
  const { getServer } = setupAuthContext()

  beforeEach(() => {
    getServer().use(
      http.post(
        'http://localhost:3001/v1/organisations/:orgId/registrations/:regId/summary-logs/:summaryLogId/upload-completed',
        () => HttpResponse.json({ success: true }, { status: 200 })
      )
    )
  })

  const exporterMeta = createWasteBalanceMeta('EXPORTER')
  const sentOnMeta = createWasteBalanceMeta('REPROCESSOR_OUTPUT')

  const exporterData = (rows) => ({
    RECEIVED_LOADS_FOR_EXPORT: {
      location: { sheet: 'Received', row: TABLE_HEADER_ROW, column: 'A' },
      headers: EXPORTER_HEADERS,
      rows: rows.map((row, index) => ({
        rowNumber: FIRST_DATA_ROW + index,
        values: createExporterRowValues(row)
      }))
    }
  })

  const sentOnData = (rows) => ({
    SENT_ON_LOADS: {
      location: { sheet: 'Sent on', row: TABLE_HEADER_ROW, column: 'A' },
      headers: REPROCESSOR_SENT_ON_HEADERS,
      rows: rows.map((row, index) => ({
        rowNumber: FIRST_DATA_ROW + index,
        values: createReprocessorSentOnRowValues(row)
      }))
    }
  })

  const upload = async (env, summaryLogId, fileId, meta, data) => {
    const { server, fileDataMap, organisationId, registrationId } = env
    fileDataMap[fileId] = { meta, data }

    await server.inject({
      method: 'POST',
      url: buildPostUrl(summaryLogId, { accredited: env.accredited }),
      payload: {
        uploadStatus: 'ready',
        metadata: { organisationId, registrationId },
        form: {
          summaryLogUpload: {
            fileId,
            filename: 'waste-data.xlsx',
            fileStatus: UPLOAD_STATUS.COMPLETE,
            contentType:
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            contentLength: 12345,
            checksumSha256: 'abc123',
            detectedContentType:
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            s3Bucket: 're-ex-summary-logs',
            s3Key: `/organisations/${TEST_ORGANISATION_NUMBER}/registrations/${TEST_REGISTRATION_NUMBER}/${fileId}/waste-data.xlsx`
          }
        },
        numberOfRejectedFiles: 0
      }
    })

    await pollForValidation(server, summaryLogId)
  }

  const submit = async (env, summaryLogId, fileId, meta, data) => {
    await upload(env, summaryLogId, fileId, meta, data)
    await env.server.inject({
      method: 'POST',
      url: buildSubmitUrl(summaryLogId),
      ...asOperator()
    })
    await pollWhileStatus(env.server, summaryLogId, {
      waitWhile: SUMMARY_LOG_STATUS.SUBMITTING,
      maxAttempts: 10
    })
  }

  const closeReport = async (env, { cadence, period }) => {
    const organisation =
      await env.organisationReadRepository.findByOrganisationNumber(
        env.reportKey.organisationNumber
      )
    assertPresent(organisation)
    const registration =
      organisation.registrations[env.reportKey.registrationNumber]
    const accreditation =
      cadence === 'monthly' ? registration.accreditations[YEAR] : null

    const report = await createReportForPeriod({
      reportsRepository: env.reportsRepository,
      summaryLogsRepository: env.summaryLogsRepository,
      summaryLogRowStatesRepository: env.summaryLogRowStatesRepository,
      packagingRecyclingNotesRepository: env.packagingRecyclingNotesRepository,
      numbers: env.reportKey,
      reportRegistration: { registration, accreditation },
      year: YEAR,
      cadenceAccreditation: cadenceAccreditationFor(
        cadence,
        accreditation?.accreditationNumber ?? null
      ),
      period,
      submissionNumber: 1,
      requiredPeriods: generateAllPeriodsForYear(cadence, YEAR),
      changedBy: CHANGED_BY
    })
    await env.reportsRepository.updateReportStatus({
      reportId: report.id,
      version: report.version,
      status: REPORT_STATUS.READY_TO_SUBMIT,
      slot: REPORT_STATUS_SLOT.READY,
      changedBy: CHANGED_BY
    })
    await env.reportsRepository.updateReportStatus({
      reportId: report.id,
      version: report.version + 1,
      status: REPORT_STATUS.SUBMITTED,
      slot: REPORT_STATUS_SLOT.SUBMITTED,
      changedBy: CHANGED_BY,
      submissionDeclaredBy: 'Test User'
    })
  }

  const sectionsOf = async (env, { cadence, period }) => {
    const base = `/organisations/${TEST_ORGANISATION_NUMBER}/registrations/${TEST_REGISTRATION_NUMBER}`
    const url =
      cadence === 'monthly'
        ? `${base}/accreditations/${YEAR}/reports/monthly/${period}/submissions/1/resubmission-reasons`
        : `${base}/reports/${YEAR}/quarterly/${period}/submissions/1/resubmission-reasons`

    const response = await env.server.inject({
      method: 'GET',
      url,
      ...asSupport()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    return JSON.parse(response.payload).changesSinceSubmission.sections
  }

  const newEnvironment = (options) =>
    setupWasteBalanceIntegrationEnvironment({
      organisationId: new ObjectId().toString(),
      registrationId: new ObjectId().toString(),
      ...options
    })

  describe('an exporter', () => {
    // Received in January, exported in February.
    const receivedJanuaryExportedFebruary = {
      rowId: 1001,
      dateReceived: RECEIVED_IN_JANUARY,
      dateReceivedByOsr: IN_FEBRUARY,
      exportDate: IN_FEBRUARY,
      exportTonnage: 100
    }

    it('compares a row under the section whose date falls in each period', async () => {
      const env = await newEnvironment({ processingType: 'exporter' })
      await submit(
        env,
        'sl-first',
        'file-first',
        exporterMeta,
        exporterData([receivedJanuaryExportedFebruary])
      )
      await closeReport(env, JANUARY)
      await closeReport(env, FEBRUARY)

      await submit(
        env,
        'sl-later',
        'file-later',
        exporterMeta,
        exporterData([
          {
            ...receivedJanuaryExportedFebruary,
            activitiesCarriedOutBySupplier: 'Sorting',
            exportTonnage: 90
          }
        ])
      )

      const [january, february] = [
        await sectionsOf(env, JANUARY),
        await sectionsOf(env, FEBRUARY)
      ]
      expect(january).toEqual({
        wasteReceived: [
          {
            rowId: '1001',
            wasteRecordType: 'exported',
            change: 'changed',
            fields: [
              {
                field: 'ACTIVITIES_CARRIED_OUT_BY_SUPPLIER',
                before: 'Baling',
                after: 'Sorting'
              }
            ]
          }
        ]
      })
      expect(february).toEqual({
        wasteExported: [
          {
            rowId: '1001',
            wasteRecordType: 'exported',
            change: 'changed',
            fields: [
              {
                field: 'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED',
                before: 100,
                after: 90
              }
            ]
          }
        ]
      })
    })

    it('compares waste exported and waste repatriated rows by their own dates', async () => {
      const refusedInJanuaryRepatriatedInFebruary = {
        rowId: 1001,
        exportDate: EXPORTED_IN_JANUARY,
        exportTonnage: 8,
        wasteRefused: 'Yes',
        dateRepatriated: '2026-02-10'
      }
      const env = await newEnvironment({ processingType: 'exporter' })
      await submit(
        env,
        'sl-first',
        'file-first',
        exporterMeta,
        exporterData([refusedInJanuaryRepatriatedInFebruary])
      )
      await closeReport(env, JANUARY)
      await closeReport(env, FEBRUARY)

      await submit(
        env,
        'sl-later',
        'file-later',
        exporterMeta,
        exporterData([
          { ...refusedInJanuaryRepatriatedInFebruary, exportTonnage: 6 }
        ])
      )

      const tonnageChange = {
        rowId: '1001',
        wasteRecordType: 'exported',
        change: 'changed',
        fields: [
          {
            field: 'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED',
            before: 8,
            after: 6
          }
        ]
      }
      expect(await sectionsOf(env, JANUARY)).toEqual({
        wasteExported: [tonnageChange]
      })
      expect(await sectionsOf(env, FEBRUARY)).toEqual({
        wasteRepatriated: [tonnageChange]
      })
    })

    it('lists a row newly repatriated within the period under repatriated, with its date', async () => {
      const exportedInJanuary = {
        rowId: 1001,
        exportDate: EXPORTED_IN_JANUARY,
        exportTonnage: 8
      }
      const env = await newEnvironment({ processingType: 'exporter' })
      await submit(
        env,
        'sl-first',
        'file-first',
        exporterMeta,
        exporterData([exportedInJanuary])
      )
      await closeReport(env, JANUARY)

      await submit(
        env,
        'sl-later',
        'file-later',
        exporterMeta,
        exporterData([
          {
            ...exportedInJanuary,
            wasteStopped: 'Yes',
            dateRepatriated: '2026-01-30'
          }
        ])
      )

      const sections = await sectionsOf(env, JANUARY)
      expect(sections.wasteExported[0].fields).toEqual([
        { field: 'WAS_THE_WASTE_STOPPED', before: 'No', after: 'Yes' }
      ])
      expect(sections.wasteRepatriated).toMatchObject([
        {
          rowId: '1001',
          change: 'movedIn',
          fields: [
            {
              field: 'DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED',
              before: null
            }
          ]
        }
      ])
    })
  })

  describe('a reprocessor', () => {
    it('lists a changed sent-on row under waste sent on', async () => {
      const env = await newEnvironment({
        processingType: 'reprocessor',
        reprocessingType: 'output'
      })
      await submit(
        env,
        'sl-first',
        'file-first',
        sentOnMeta,
        sentOnData([{ rowId: 5001, destinationName: 'Dest A' }])
      )
      await closeReport(env, JANUARY)

      await submit(
        env,
        'sl-later',
        'file-later',
        sentOnMeta,
        sentOnData([{ rowId: 5001, destinationName: 'Dest B' }])
      )

      expect(await sectionsOf(env, JANUARY)).toEqual({
        wasteSentOn: [
          {
            rowId: '5001',
            wasteRecordType: 'sentOn',
            change: 'changed',
            fields: [
              {
                field: 'FINAL_DESTINATION_NAME',
                before: 'Dest A',
                after: 'Dest B'
              }
            ]
          }
        ]
      })
    })
  })

  describe('a registered-only operator', () => {
    const registeredOnlyMeta = createRegisteredOnlyMeta(
      'REPROCESSOR_REGISTERED_ONLY'
    )
    const receivedData = (cells) => ({
      RECEIVED_LOADS_FOR_REPROCESSING: tableOf('Received', [
        createRegisteredOnlyReceivedRow({ rowId: 1001, ...cells })
      ])
    })

    it('places received rows in the period by the month field', async () => {
      const env = await newEnvironment({
        processingType: 'reprocessor',
        accredited: false
      })
      await submit(
        env,
        'sl-first',
        'file-first',
        registeredOnlyMeta,
        receivedData({ month: '2026-01-01' })
      )
      await closeReport(env, Q1)

      await submit(env, 'sl-later', 'file-later', registeredOnlyMeta, {
        RECEIVED_LOADS_FOR_REPROCESSING: tableOf('Received', [
          {
            ...createRegisteredOnlyReceivedRow({
              rowId: 1001,
              month: '2026-04-01'
            }),
            SUPPLIER_NAME: 'Other Supplier'
          }
        ])
      })

      expect(await sectionsOf(env, Q1)).toMatchObject({
        wasteReceived: [
          {
            rowId: '1001',
            change: 'movedOut',
            fields: [
              { field: 'MONTH_RECEIVED_FOR_REPROCESSING' },
              {
                field: 'SUPPLIER_NAME',
                before: 'Supplier Co',
                after: 'Other Supplier'
              }
            ]
          }
        ]
      })
    })
  })
})
