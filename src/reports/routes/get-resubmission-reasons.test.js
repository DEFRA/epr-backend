import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { toYear } from '#common/helpers/dates/year.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import {
  createInMemoryOrganisationReadRepository,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import { StatusCodes } from 'http-status-codes'
import { createTestServer } from '#test/create-test-server.js'
import { asOperator, asRegulator, asSupport } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { createInMemoryReportsRepository } from '#reports/repository/inmemory.js'
import {
  createAndSubmitReport,
  reportKeyOf
} from '#reports/repository/contract/test-data.js'

const YEAR = toYear(2026)
const REQUESTED_BY = {
  id: 'user-1',
  name: 'Asked Operator',
  email: 'operator@example.com',
  position: 'Director'
}

describe('GET /organisations/{organisationNumber}/registrations/{registrationNumber}/reports/{year}/{cadence}/{period}/submissions/{submissionNumber}/resubmission-reasons', () => {
  setupAuthContext()

  /**
   * @param {Record<string, unknown>} [reportOverrides]
   */
  const createServerWithSubmittedReport = async (reportOverrides = {}) => {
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
    const key = {
      ...reportKeyOf(org, registration),
      year: YEAR,
      cadence: /** @type {const} */ ('quarterly'),
      period: 1
    }
    await createAndSubmitReport(reportsRepository, laggingStores, {
      ...key,
      ...reportOverrides
    })

    const server = await createTestServer({
      laggingStores,
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          org
        ]),
        reportsRepository: reportsRepositoryFactory
      }
    })

    return {
      server,
      reportsRepository,
      key,
      url: `/organisations/${org.organisationNumber}/registrations/${registration.registrationNumber}/reports/${YEAR}/quarterly/1/submissions/1/resubmission-reasons`
    }
  }

  const requestByOperator = (reportsRepository, key) =>
    reportsRepository.markSubmittedReportRequiringResubmissionByOperator({
      ...key,
      submissionNumber: 1,
      requestedBy: REQUESTED_BY,
      requestedAt: '2026-12-02T10:14:00.000Z'
    })

  it('says who asked for resubmission and when, naming them as a report does', async () => {
    const { server, reportsRepository, key, url } =
      await createServerWithSubmittedReport()
    await requestByOperator(reportsRepository, key)
    await server.laggingStores.settled()

    const response = await server.inject({ method: 'GET', url, ...asSupport() })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(JSON.parse(response.payload).flaggedBecause).toEqual({
      operatorRequested: {
        requestedAt: '2026-12-02T10:14:00.000Z',
        requestedBy: {
          name: REQUESTED_BY.name,
          position: REQUESTED_BY.position
        }
      }
    })
    expect(response.payload).not.toContain(REQUESTED_BY.email)
    expect(response.payload).not.toContain(REQUESTED_BY.id)
  })

  it('says why no comparison is possible when the report has no stored source rows, and still names the report source', async () => {
    const { server, reportsRepository, key, url } =
      await createServerWithSubmittedReport()
    await requestByOperator(reportsRepository, key)
    await server.laggingStores.settled()

    const response = await server.inject({ method: 'GET', url, ...asSupport() })

    expect(JSON.parse(response.payload).changesSinceSubmission).toEqual({
      cannotCompare: 'its source submission has no row states',
      reportSource: { summaryLogId: null, fileId: 'sl-1', submittedAt: null },
      latest: null
    })
  })

  it('compares a report built from no summary log, which has no report source to link', async () => {
    const { server, reportsRepository, key, url } =
      await createServerWithSubmittedReport({
        source: { summaryLogId: null, lastUploadedAt: null }
      })
    await requestByOperator(reportsRepository, key)
    await server.laggingStores.settled()

    const response = await server.inject({ method: 'GET', url, ...asSupport() })

    expect(JSON.parse(response.payload).changesSinceSubmission).toEqual({
      reportSource: null,
      latest: null,
      changedFields: [],
      sections: {}
    })
  })

  it('names the restating upload by file when no summary log holds that file', async () => {
    const { server, reportsRepository, key, url } =
      await createServerWithSubmittedReport()
    await reportsRepository.markSubmittedReportsRequiringResubmission({
      organisationNumber: key.organisationNumber,
      registrationNumber: key.registrationNumber,
      summaryLogId: toSummaryLogFileId('file-unknown'),
      uploadedAt: '2026-11-19T12:26:26.358Z',
      periods: [{ year: YEAR, cadence: 'quarterly', period: 1 }]
    })
    await server.laggingStores.settled()

    const response = await server.inject({ method: 'GET', url, ...asSupport() })

    expect(JSON.parse(response.payload).flaggedBecause).toEqual({
      closedPeriodRestated: {
        uploadedAt: '2026-11-19T12:26:26.358Z',
        summaryLog: { summaryLogId: null, fileId: 'file-unknown' }
      }
    })
  })

  it('answers 404 when the report is not flagged', async () => {
    const { server, url } = await createServerWithSubmittedReport()

    const response = await server.inject({ method: 'GET', url, ...asSupport() })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
  })

  it.each([
    ['an operator', asOperator()],
    ['a regulator', asRegulator()]
  ])('answers 403 to %s', async (_who, auth) => {
    const { server, reportsRepository, key, url } =
      await createServerWithSubmittedReport()
    await requestByOperator(reportsRepository, key)
    await server.laggingStores.settled()

    const response = await server.inject({ method: 'GET', url, ...auth })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
  })
})
