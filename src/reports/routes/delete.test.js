import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { calendarDate } from '#common/helpers/date-formatter.js'
import {
  createInMemoryOrganisationReadRepository,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import { toYear } from '#common/helpers/dates/year.js'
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
import * as reportAudit from '#reports/application/audit.js'

vi.mock('#reports/application/audit.js', () => ({
  auditReportDelete: vi.fn().mockResolvedValue(undefined)
}))

const YEAR = toYear(2026)

describe('DELETE /organisations/{organisationNumber}/registrations/{registrationNumber}/reports/{year}/{cadence}/{period}/submissions/{submissionNumber}', () => {
  setupAuthContext()

  const createServer = async ({ withReport = true } = {}) => {
    const registration = { registrationNumber: REPROCESSOR_NUMBER }
    const org = buildReadOrganisation({
      registrations: {
        [REPROCESSOR_NUMBER]: buildReadReprocessorRegistration()
      }
    })

    const laggingStores = createLaggingStores()
    const reportsRepositoryFactory = createInMemoryReportsRepository(
      undefined,
      laggingStores
    )
    const reportsRepository = reportsRepositoryFactory()

    const createdReport = withReport
      ? await reportsRepository.createReport(
          buildCreateReportParams({
            ...reportKeyOf(org, registration),
            year: YEAR,
            cadence: CADENCE.quarterly,
            period: 1,
            startDate: calendarDate('2026-01-01'),
            endDate: calendarDate('2026-03-31'),
            dueDate: calendarDate('2026-04-20')
          })
        )
      : undefined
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

    const reports = `/organisations/${org.organisationNumber}/registrations/${registration.registrationNumber}/reports/${YEAR}`

    return {
      server,
      key: reportKeyOf(org, registration),
      reportId: /** @type {string} */ (createdReport?.id),
      reportsRepository,
      /** @param {string} [cadence] */
      deleteReport: (cadence = 'quarterly') =>
        server.inject({
          method: 'DELETE',
          url: `${reports}/${cadence}/1/submissions/1`,
          ...asOperator()
        })
    }
  }

  describe('successful deletion', () => {
    it('returns 204 and removes report from period slot', async () => {
      const { server, key, reportsRepository, deleteReport } =
        await createServer()

      const response = await deleteReport()

      expect(response.statusCode).toBe(StatusCodes.NO_CONTENT)

      await server.laggingStores.timePassesBetweenRequests()
      const periodicReport = await reportsRepository.findPeriodicReport({
        ...key,
        year: YEAR
      })
      expect(periodicReport).toBeNull()
    })

    it('returns 204 when report is ready_to_submit', async () => {
      const { server, reportsRepository, reportId, deleteReport } =
        await createServer()

      await reportsRepository.updateReportStatus({
        reportId,
        version: 1,
        status: 'ready_to_submit',
        slot: REPORT_STATUS_SLOT.READY,
        changedBy: { id: 'test', name: 'Test', position: 'Officer' }
      })
      await server.laggingStores.settled()

      const response = await deleteReport()

      expect(response.statusCode).toBe(StatusCodes.NO_CONTENT)
    })
  })

  describe('auditing', () => {
    beforeEach(() => vi.clearAllMocks())

    it('calls auditReportDelete with correct params on successful delete', async () => {
      const { key, reportId, deleteReport } = await createServer()

      await deleteReport()

      expect(reportAudit.auditReportDelete).toHaveBeenCalledWith(
        expect.any(Object),
        {
          ...key,
          accreditationNumber: null,
          year: YEAR,
          cadence: 'quarterly',
          period: 1,
          submissionNumber: expect.anything(),
          reportId,
          previous: expect.objectContaining({
            id: reportId,
            version: 1,
            status: expect.objectContaining({ currentStatus: 'in_progress' })
          })
        }
      )
    })
  })

  describe('status guard', () => {
    it('returns 409 when most recent report is submitted', async () => {
      const { server, reportsRepository, reportId, deleteReport } =
        await createServer()

      await reportsRepository.updateReportStatus({
        reportId,
        version: 1,
        status: 'ready_to_submit',
        slot: REPORT_STATUS_SLOT.READY,
        changedBy: { id: 'test', name: 'Test', position: 'Officer' }
      })

      await reportsRepository.updateReportStatus({
        reportId,
        version: 2,
        status: 'submitted',
        slot: REPORT_STATUS_SLOT.SUBMITTED,
        changedBy: { id: 'test', name: 'Test', position: 'Officer' },
        submissionDeclaredBy: 'Test User'
      })
      await server.laggingStores.settled()

      const response = await deleteReport()

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    })

    it('returns 404 when report was already deleted', async () => {
      const { deleteReport } = await createServer()

      await deleteReport()

      const response = await deleteReport()

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })
  })

  describe('error handling', () => {
    it('returns 404 when no report exists for period', async () => {
      const { deleteReport } = await createServer({ withReport: false })

      const response = await deleteReport()

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 422 for invalid cadence', async () => {
      const { deleteReport } = await createServer({ withReport: false })

      const response = await deleteReport('biweekly')

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })
  })
})
