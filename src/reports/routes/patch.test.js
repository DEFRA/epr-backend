import { toYear } from '#common/helpers/dates/year.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import {
  createInMemoryOrganisationReadRepository,
  buildReadAccreditation,
  buildReadExporterAccreditation,
  buildReadExporterRegistration,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  EXPORTER_NUMBER,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { StatusCodes } from 'http-status-codes'
import { createTestServer } from '#test/create-test-server.js'
import { asOperator } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { createInMemoryReportsRepository } from '#reports/repository/inmemory.js'
import {
  buildCreateReportParams,
  reportKeyOf
} from '#reports/repository/contract/test-data.js'
import { REPORT_STATUS_SLOT } from '#reports/domain/report-status.js'
import { buildUpdatedPrn } from './patch.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'

const YEAR = toYear(2026)

const STREAMS = {
  registeredOnly: { cadence: CADENCE.quarterly, period: 1 },
  accredited: { cadence: CADENCE.monthly, period: 7 }
}

const UNENTERED_RECYCLING_ACTIVITY = {
  totalTonnageReceived: 200,
  suppliers: [],
  tonnageRecycled: null,
  tonnageNotRecycled: null
}

const EXPORT_ACTIVITY = {
  overseasSites: [],
  unapprovedOverseasSites: [],
  totalTonnageExported: 0,
  tonnageReceivedNotExported: null,
  tonnageRefusedAtDestination: 0,
  tonnageStoppedDuringExport: 0,
  totalTonnageRefusedOrStopped: 0,
  tonnageRepatriated: 0
}

describe('PATCH /organisations/{organisationNumber}/registrations/{registrationNumber}/.../submissions/{submissionNumber}', () => {
  setupAuthContext()

  /**
   * @param {{
   *   accredited?: boolean,
   *   wasteProcessingType?: 'reprocessor' | 'exporter',
   *   report?: object
   * }} [options]
   */
  const createServer = async ({
    accredited = false,
    wasteProcessingType = 'reprocessor',
    report = {}
  } = {}) => {
    const isExporter = wasteProcessingType === 'exporter'
    const registrationNumber = isExporter ? EXPORTER_NUMBER : REPROCESSOR_NUMBER
    const registration = { registrationNumber }
    /** @type {Record<string, any>} */
    const accreditations = accredited
      ? {
          [YEAR]: isExporter
            ? buildReadExporterAccreditation()
            : buildReadAccreditation()
        }
      : {}
    const org = buildReadOrganisation({
      registrations: {
        [registrationNumber]: isExporter
          ? buildReadExporterRegistration({ accreditations })
          : buildReadReprocessorRegistration({ accreditations })
      }
    })
    const { cadence, period } = accredited
      ? STREAMS.accredited
      : STREAMS.registeredOnly

    const laggingStores = createLaggingStores()
    const reportsRepositoryFactory = createInMemoryReportsRepository(
      undefined,
      laggingStores
    )
    const reportsRepository = reportsRepositoryFactory()

    const createdReport = await reportsRepository.createReport(
      buildCreateReportParams({
        ...reportKeyOf(org, registration),
        year: YEAR,
        cadence,
        period,
        wasteProcessingType,
        ...report
      })
    )
    await laggingStores.settled()

    const server = await createTestServer({
      laggingStores,
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          org
        ]),
        reportsRepository: reportsRepositoryFactory
      }
    })

    const registrationUrl = `/organisations/${org.organisationNumber}/registrations/${registration.registrationNumber}`
    const reports = accredited
      ? `${registrationUrl}/accreditations/${YEAR}/reports/${cadence}`
      : `${registrationUrl}/reports/${YEAR}/${cadence}`

    return {
      ...reportKeyOf(org, registration),
      reportId: createdReport.id,
      reportsRepository,
      laggingStores,
      /**
       * @param {object} payload
       * @param {{ period?: number, cadence?: string }} [target]
       */
      patchReport: async (
        payload,
        { period: targetPeriod = period, cadence: targetCadence } = {}
      ) => {
        const base = targetCadence
          ? `${registrationUrl}/reports/${YEAR}/${targetCadence}`
          : reports
        const response = await server.inject({
          method: 'PATCH',
          url: `${base}/${targetPeriod}/submissions/1`,
          payload,
          ...asOperator()
        })
        return {
          statusCode: response.statusCode,
          body: JSON.parse(response.payload)
        }
      }
    }
  }

  /**
   * @param {ReportsRepository} reportsRepository
   * @param {string} reportId
   */
  const markReadyToSubmit = (reportsRepository, reportId) =>
    reportsRepository.updateReportStatus({
      reportId,
      version: 1,
      status: 'ready_to_submit',
      slot: REPORT_STATUS_SLOT.READY,
      changedBy: { id: 'user-1', name: 'Test User', position: 'tester' }
    })

  describe('updating supporting information', () => {
    it('returns 200 with updated report', async () => {
      const { reportsRepository, reportId, patchReport } = await createServer()

      const before = await reportsRepository.findReportById(reportId)
      expect(before.supportingInformation).toBeUndefined()

      const { statusCode, body } = await patchReport({
        supportingInformation: 'Supply chain disruption'
      })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.supportingInformation).toBe('Supply chain disruption')
    })

    it('accepts empty string for supporting information', async () => {
      const { patchReport } = await createServer()

      const { statusCode, body } = await patchReport({
        supportingInformation: ''
      })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.supportingInformation).toBe('')
    })

    it('increments report version after update', async () => {
      const { reportsRepository, reportId, patchReport } = await createServer()

      const before = await reportsRepository.findReportById(reportId)
      expect(before.version).toBe(1)

      const { body } = await patchReport({ supportingInformation: 'notes' })

      expect(body.version).toBe(2)
    })
  })

  describe('updating PRN data fields', () => {
    const accreditedWithPrn = (issuedTonnage = 100) =>
      createServer({ accredited: true, report: { prn: { issuedTonnage } } })

    it('returns 200 when patching prnRevenue', async () => {
      const { patchReport } = await accreditedWithPrn()

      const { statusCode, body } = await patchReport({ prnRevenue: 1576.12 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.prn.totalRevenue).toBe(1576.12)
    })

    it('returns 200 when patching freeTonnage', async () => {
      const { patchReport } = await accreditedWithPrn()

      const { statusCode, body } = await patchReport({ freeTonnage: 5 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.prn.freeTonnage).toBe(5)
    })

    it('returns 200 when patching zero freeTonnage', async () => {
      const { patchReport } = await accreditedWithPrn()

      const { statusCode, body } = await patchReport({ freeTonnage: 0 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.prn.freeTonnage).toBe(0)
    })

    it('returns 200 when patching both PRN fields and both tonnages in one request', async () => {
      const { patchReport } = await createServer({
        accredited: true,
        report: {
          prn: { issuedTonnage: 100 },
          recyclingActivity: UNENTERED_RECYCLING_ACTIVITY
        }
      })

      const { statusCode, body } = await patchReport({
        prnRevenue: 1576.12,
        freeTonnage: 0,
        tonnageRecycled: 100.5,
        tonnageNotRecycled: 20
      })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.prn.totalRevenue).toBe(1576.12)
      expect(body.prn.freeTonnage).toBe(0)
      expect(body.recyclingActivity.tonnageRecycled).toBe(100.5)
      expect(body.recyclingActivity.tonnageNotRecycled).toBe(20)
    })

    it('preserves existing prn fields when patching only one field', async () => {
      const { laggingStores, patchReport } = await accreditedWithPrn()

      await patchReport({ prnRevenue: 500 })
      await laggingStores.timePassesBetweenRequests()
      const { statusCode, body } = await patchReport({ freeTonnage: 10 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.prn.totalRevenue).toBe(500)
      expect(body.prn.freeTonnage).toBe(10)
      expect(body.prn.averagePricePerTonne).toBeCloseTo(5.56, 1)
    })

    it.each([1576.12, 1576.1, 1576, 0, 0.07])(
      'returns 200 when prn-revenue is %s',
      async (prnRevenue) => {
        const { patchReport } = await accreditedWithPrn()

        const { statusCode } = await patchReport({ prnRevenue })

        expect(statusCode).toBe(StatusCodes.OK)
      }
    )

    it.each([1576.123, 0.001, 99.999])(
      'returns 422 when prn-revenue is %s (more than 2 decimal places)',
      async (prnRevenue) => {
        const { patchReport } = await accreditedWithPrn()

        const { statusCode } = await patchReport({ prnRevenue })

        expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      }
    )

    it('returns 422 when prnRevenue is negative', async () => {
      const { patchReport } = await accreditedWithPrn()

      const { statusCode, body } = await patchReport({ prnRevenue: -1 })

      expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(body.message).toBe(
        '"prnRevenue" must be greater than or equal to 0'
      )
    })

    it('returns 422 when free-tonnage is not a whole number', async () => {
      const { patchReport } = await accreditedWithPrn()

      const { statusCode } = await patchReport({ freeTonnage: 10.5 })

      expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 400 when freeTonnage exceeds issued tonnage', async () => {
      const { patchReport } = await accreditedWithPrn()

      const { statusCode } = await patchReport({ freeTonnage: 101 })

      expect(statusCode).toBe(StatusCodes.BAD_REQUEST)
    })

    it('returns 200 when freeTonnage equals issued tonnage', async () => {
      const { patchReport } = await accreditedWithPrn(50)

      const { statusCode } = await patchReport({ freeTonnage: 50 })

      expect(statusCode).toBe(StatusCodes.OK)
    })
  })

  describe('updating recycling activity fields', () => {
    const withRecyclingActivity = () =>
      createServer({
        report: {
          recyclingActivity: UNENTERED_RECYCLING_ACTIVITY
        }
      })

    it('returns 200 when patching tonnageRecycled', async () => {
      const { patchReport } = await withRecyclingActivity()

      const { statusCode, body } = await patchReport({ tonnageRecycled: 100.5 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.recyclingActivity.tonnageRecycled).toBe(100.5)
    })

    it('returns 200 when patching tonnageNotRecycled', async () => {
      const { patchReport } = await withRecyclingActivity()

      const { statusCode, body } = await patchReport({ tonnageNotRecycled: 20 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.recyclingActivity.tonnageNotRecycled).toBe(20)
    })

    it('returns 200 when patching both tonnage fields in one request', async () => {
      const { patchReport } = await withRecyclingActivity()

      const { statusCode, body } = await patchReport({
        tonnageRecycled: 100,
        tonnageNotRecycled: 20
      })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.recyclingActivity.tonnageRecycled).toBe(100)
      expect(body.recyclingActivity.tonnageNotRecycled).toBe(20)
    })

    it('preserves existing recyclingActivity fields when patching one field', async () => {
      const { laggingStores, patchReport } = await withRecyclingActivity()

      await patchReport({ tonnageRecycled: 100 })
      await laggingStores.timePassesBetweenRequests()
      const { statusCode, body } = await patchReport({ tonnageNotRecycled: 20 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.recyclingActivity.tonnageRecycled).toBe(100)
      expect(body.recyclingActivity.tonnageNotRecycled).toBe(20)
      expect(body.recyclingActivity.totalTonnageReceived).toBe(200)
    })

    it('sets tonnageRecycled on a report with no tonnages entered yet', async () => {
      const { patchReport } = await createServer()

      const { statusCode, body } = await patchReport({ tonnageRecycled: 50 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.recyclingActivity.tonnageRecycled).toBe(50)
    })

    it.each([100.123, 0.001, 20.999])(
      'returns 422 when tonnage-recycled is %s (more than 2 decimal places)',
      async (tonnageRecycled) => {
        const { patchReport } = await createServer()

        const { statusCode } = await patchReport({ tonnageRecycled })

        expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      }
    )

    it.each([20.123, 0.001, 5.999])(
      'returns 422 when tonnage-not-recycled is %s (more than 2 decimal places)',
      async (tonnageNotRecycled) => {
        const { patchReport } = await createServer()

        const { statusCode } = await patchReport({ tonnageNotRecycled })

        expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      }
    )

    it('returns 422 when tonnageRecycled is negative', async () => {
      const { patchReport } = await createServer()

      const { statusCode } = await patchReport({ tonnageRecycled: -1 })

      expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 400 when patching tonnageRecycled on non-in_progress report', async () => {
      const { reportsRepository, laggingStores, reportId, patchReport } =
        await createServer()
      await markReadyToSubmit(reportsRepository, reportId)
      await laggingStores.settled()

      const { statusCode } = await patchReport({ tonnageRecycled: 100 })

      expect(statusCode).toBe(StatusCodes.BAD_REQUEST)
    })
  })

  describe('updating export activity fields', () => {
    it('returns 200 when patching tonnageNotExported', async () => {
      const { patchReport } = await createServer({
        wasteProcessingType: 'exporter',
        report: { exportActivity: EXPORT_ACTIVITY }
      })

      const { statusCode, body } = await patchReport({
        tonnageNotExported: 15.5
      })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.exportActivity.tonnageReceivedNotExported).toBe(15.5)
    })

    it('preserves existing exportActivity fields when patching tonnageNotExported', async () => {
      const { patchReport } = await createServer({
        wasteProcessingType: 'exporter',
        report: {
          exportActivity: { ...EXPORT_ACTIVITY, totalTonnageExported: 20 }
        }
      })

      const { statusCode, body } = await patchReport({ tonnageNotExported: 10 })

      expect(statusCode).toBe(StatusCodes.OK)
      expect(body.exportActivity.tonnageReceivedNotExported).toBe(10)
      expect(body.exportActivity.totalTonnageExported).toBe(20)
    })

    it('returns 400 when patching tonnageNotExported for an accredited exporter', async () => {
      const { patchReport } = await createServer({
        accredited: true,
        wasteProcessingType: 'exporter',
        report: { prn: { issuedTonnage: 100 } }
      })

      const { statusCode } = await patchReport({ tonnageNotExported: 10 })

      expect(statusCode).toBe(StatusCodes.BAD_REQUEST)
    })

    it('returns 400 when patching tonnageNotExported for a reprocessor', async () => {
      const { patchReport } = await createServer()

      const { statusCode } = await patchReport({ tonnageNotExported: 10 })

      expect(statusCode).toBe(StatusCodes.BAD_REQUEST)
    })

    it('returns 422 when tonnageNotExported is negative', async () => {
      const { patchReport } = await createServer({
        wasteProcessingType: 'exporter'
      })

      const { statusCode } = await patchReport({ tonnageNotExported: -1 })

      expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it.each([10.123, 0.001, 5.999])(
      'returns 422 when tonnageNotExported is %s (more than 2 decimal places)',
      async (tonnageNotExported) => {
        const { patchReport } = await createServer({
          wasteProcessingType: 'exporter'
        })

        const { statusCode } = await patchReport({ tonnageNotExported })

        expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      }
    )
  })

  describe('PRN data status guard', () => {
    it('returns 400 when patching PRN fields on a report with no PRN record', async () => {
      const { patchReport } = await createServer()

      const { statusCode } = await patchReport({ prnRevenue: 100 })

      expect(statusCode).toBe(StatusCodes.BAD_REQUEST)
    })

    it('returns 400 when patching prnRevenue on non-in_progress report', async () => {
      const { reportsRepository, laggingStores, reportId, patchReport } =
        await createServer({
          accredited: true,
          report: { prn: { issuedTonnage: 100 } }
        })
      await markReadyToSubmit(reportsRepository, reportId)
      await laggingStores.settled()

      const { statusCode } = await patchReport({ prnRevenue: 100 })

      expect(statusCode).toBe(StatusCodes.BAD_REQUEST)
    })
  })

  describe('error handling', () => {
    it('returns 400 when report is submitted', async () => {
      const { reportsRepository, laggingStores, reportId, patchReport } =
        await createServer()
      await markReadyToSubmit(reportsRepository, reportId)
      await reportsRepository.updateReportStatus({
        reportId,
        version: 2,
        status: 'submitted',
        slot: REPORT_STATUS_SLOT.SUBMITTED,
        changedBy: { id: 'test', name: 'Test', position: 'Officer' },
        submissionDeclaredBy: 'Test User'
      })
      await laggingStores.settled()

      const { statusCode } = await patchReport({
        supportingInformation: 'too late'
      })

      expect(statusCode).toBe(StatusCodes.BAD_REQUEST)
    })

    it('returns 422 when status is sent via PATCH', async () => {
      const { patchReport } = await createServer()

      const { statusCode } = await patchReport({ status: 'ready_to_submit' })

      expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 404 when no report exists for period', async () => {
      const { patchReport } = await createServer()

      const { statusCode } = await patchReport(
        { supportingInformation: 'notes' },
        { period: 2 }
      )

      expect(statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 404 naming the period when no accredited report exists for it', async () => {
      const { patchReport } = await createServer({
        accredited: true,
        report: { prn: { issuedTonnage: 100 } }
      })

      const { statusCode, body } = await patchReport(
        { prnRevenue: 100 },
        { period: 12 }
      )

      expect(statusCode).toBe(StatusCodes.NOT_FOUND)
      expect(body.message).toBe('No report found for monthly period 12 of 2026')
    })

    it('returns 422 when payload is empty', async () => {
      const { patchReport } = await createServer()

      const { statusCode, body } = await patchReport({})

      expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(body.message).toBe('"ReportPatchPayload" must have at least 1 key')
    })

    it('returns 422 when supporting information exceeds max length', async () => {
      const { patchReport } = await createServer()

      const { statusCode } = await patchReport({
        supportingInformation: 'x'.repeat(2001)
      })

      expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 422 for invalid cadence', async () => {
      const { patchReport } = await createServer()

      const { statusCode } = await patchReport(
        { supportingInformation: 'notes' },
        { cadence: 'biweekly' }
      )

      expect(statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })
  })

  describe('when report is stale', () => {
    it('returns 409 with summary_log_changed code', async () => {
      const {
        organisationNumber,
        registrationNumber,
        reportsRepository,
        laggingStores,
        patchReport
      } = await createServer()

      await reportsRepository.markActiveReportsStaleForSummaryLog({
        organisationNumber,
        registrationNumber,
        year: YEAR,
        summaryLogId: toSummaryLogFileId('sl-new'),
        uploadedAt: new Date().toISOString()
      })
      await laggingStores.settled()

      const { statusCode, body } = await patchReport({
        supportingInformation: 'notes'
      })

      expect(statusCode).toBe(StatusCodes.CONFLICT)
      expect(body.code).toEqual(['summary_log_changed'])
    })
  })
})

describe('buildUpdatedPrn', () => {
  it('sets revenue and zeros average when freeTonnage is missing', () => {
    const result = buildUpdatedPrn(
      { issuedTonnage: 100, freeTonnage: null },
      500,
      undefined
    )

    expect(result.totalRevenue).toBe(500)
    expect(result.issuedTonnage).toBe(100)
    expect(result.averagePricePerTonne).toBe(0)
  })

  it('computes average when all three values are present', () => {
    const result = buildUpdatedPrn(
      { issuedTonnage: 100, freeTonnage: 0 },
      500,
      undefined
    )

    expect(result.totalRevenue).toBe(500)
    expect(result.averagePricePerTonne).toBe(5)
  })

  it('sets freeTonnage and computes average excluding free tonnage', () => {
    const result = buildUpdatedPrn(
      { issuedTonnage: 100, freeTonnage: null, totalRevenue: 500 },
      undefined,
      10
    )

    expect(result.freeTonnage).toBe(10)
    expect(result.totalRevenue).toBe(500)
    expect(result.averagePricePerTonne).toBeCloseTo(5.56, 1)
  })

  it('returns zero average when denominator is zero', () => {
    const result = buildUpdatedPrn(
      { issuedTonnage: 50, freeTonnage: null },
      500,
      50
    )

    expect(result.averagePricePerTonne).toBe(0)
  })

  it('zeros average when issuedTonnage is negative', () => {
    const result = buildUpdatedPrn(
      { issuedTonnage: -1, freeTonnage: null },
      100,
      5
    )

    expect(result.totalRevenue).toBe(100)
    expect(result.freeTonnage).toBe(5)
    expect(result.averagePricePerTonne).toBe(0)
  })
})

/**
 * @import { ReportsRepository } from '#reports/repository/port.js'
 */
