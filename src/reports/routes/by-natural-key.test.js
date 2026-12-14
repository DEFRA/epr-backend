import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import {
  createInMemoryOrganisationReadRepository,
  accreditationsByYear,
  buildReadAccreditation,
  buildReadExporterRegistration,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  EXPORTER_ACCREDITATION_NUMBER,
  EXPORTER_NUMBER,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import { toYear } from '#common/helpers/dates/year.js'
import { StatusCodes } from 'http-status-codes'

import { createTestServer } from '#test/create-test-server.js'
import { config } from '#root/config.js'
import {
  asOperator,
  asServiceMaintainer,
  asServiceMaintainerWrite
} from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { createInMemoryReportsRepository } from '#reports/repository/inmemory.js'
import {
  buildCreateReportParams,
  createAndSubmitReport,
  reportKeyOf
} from '#reports/repository/contract/test-data.js'
import {
  REPORT_STATUS,
  REPORT_STATUS_SLOT
} from '#reports/domain/report-status.js'
import { fetchReportBySubmissionNumber } from '#reports/application/report-service.js'
import { WASTE_PROCESSING_TYPE } from '#domain/organisations/model.js'
import { toSummaryLogFileId } from '#domain/summary-logs/ids.js'

/**
 * @import { Cadence } from '#reports/domain/cadence.js'
 * @import { ReportsRepository } from '#reports/repository/port.js'
 */

vi.mock('#reports/application/audit.js', () => ({
  auditReportCreate: vi.fn().mockResolvedValue(undefined),
  auditReportDelete: vi.fn().mockResolvedValue(undefined),
  auditReportStatusTransition: vi.fn().mockResolvedValue(undefined),
  auditReportRequestResubmission: vi.fn().mockResolvedValue(undefined)
}))

const REGISTERED_ONLY_NUMBER = toRegistrationNumber('R26ER5001180099PL')
const YEAR = toYear(2026)

const accredited = buildReadAccreditation()
const registeredOnlyRegistration = {
  registrationNumber: REGISTERED_ONLY_NUMBER
}
const accreditedRegistration = { registrationNumber: REPROCESSOR_NUMBER }
const accreditedExporter = { registrationNumber: EXPORTER_NUMBER }
const organisation = buildReadOrganisation({
  registrations: {
    [REGISTERED_ONLY_NUMBER]: buildReadReprocessorRegistration(),
    [REPROCESSOR_NUMBER]: buildReadReprocessorRegistration({
      accreditations: accreditationsByYear(accredited)
    }),
    [EXPORTER_NUMBER]: buildReadExporterRegistration({
      accreditations: accreditationsByYear({
        ...buildReadAccreditation({
          accreditationNumber: EXPORTER_ACCREDITATION_NUMBER
        }),
        overseasSites: {}
      })
    })
  }
})

const registrations = `/organisations/${organisation.organisationNumber}/registrations`

/** @param {{ registrationNumber?: string }} registration */
const numbersOf = (registration) => reportKeyOf(organisation, registration)

const OTHER_ORGANISATION_REGISTRATION_NUMBER =
  toRegistrationNumber('R26ER5001180098PL')
const otherOrganisation = buildReadOrganisation({
  registrations: {
    [OTHER_ORGANISATION_REGISTRATION_NUMBER]: buildReadReprocessorRegistration()
  }
})

const streams = [
  {
    stream: 'registered-only',
    registration: registeredOnlyRegistration,
    cadence: CADENCE.quarterly,
    periods: { inProgress: 1, submitted: 2, created: 3 },
    seeded: { inProgress: '', submitted: '' },
    prn: null,
    reports: `${registrations}/${REGISTERED_ONLY_NUMBER}/reports/${YEAR}/quarterly`
  },
  {
    stream: 'accredited',
    registration: accreditedRegistration,
    cadence: CADENCE.monthly,
    periods: { inProgress: 7, submitted: 8, created: 9 },
    seeded: { inProgress: '', submitted: '' },
    prn: { issuedTonnage: 0, totalRevenue: 0, freeTonnage: 0 },
    reports: `${registrations}/${REPROCESSOR_NUMBER}/accreditations/${YEAR}/reports/monthly`
  }
]

const COMPLETE_REPORT = {
  recyclingActivity: {
    suppliers: [],
    totalTonnageReceived: 0,
    tonnageRecycled: 0,
    tonnageNotRecycled: 0
  }
}

const SEEDED_CREATION = {
  createdAt: expect.any(String),
  createdBy: { name: 'Test User', position: 'Officer' }
}

const NEVER_SERVED = [
  'id',
  'organisationId',
  'registrationId',
  'details',
  'diagnostics',
  'operatorCategory'
]

describe('report routes by natural key', () => {
  setupAuthContext()

  /** @type {Awaited<ReturnType<typeof createTestServer>>} */
  let server
  /** @type {ReportsRepository} */
  let reportsRepository

  beforeEach(async () => {
    const laggingStores = createLaggingStores()
    const reportsRepositoryFactory = createInMemoryReportsRepository(
      undefined,
      laggingStores
    )
    reportsRepository = reportsRepositoryFactory()

    for (const { registration, cadence, periods, seeded, prn } of streams) {
      /** @param {number} period */
      const forPeriod = (period) => ({
        ...numbersOf(registration),
        year: YEAR,
        cadence,
        period
      })
      const inProgress = await reportsRepository.createReport(
        buildCreateReportParams({
          ...forPeriod(periods.inProgress),
          ...COMPLETE_REPORT,
          prn
        })
      )
      const submitted = await createAndSubmitReport(
        reportsRepository,
        laggingStores,
        forPeriod(periods.submitted)
      )
      seeded.inProgress = inProgress.id
      seeded.submitted = submitted
    }

    server = await createTestServer({
      laggingStores,
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation,
          otherOrganisation
        ]),
        reportsRepository: reportsRepositoryFactory
      }
    })
  })

  afterEach(async () => {
    await server.stop()
  })

  /**
   * @param {string} reports
   * @param {number} period
   */
  const submission = (reports, period) => `${reports}/${period}/submissions/1`

  describe.each(streams)(
    'for the $stream stream',
    ({ registration, cadence, reports, periods, seeded }) => {
      const inProgress = submission(reports, periods.inProgress)
      const submitted = submission(reports, periods.submitted)

      it('creates a report and serves it by its period', async () => {
        const response = await server.inject({
          method: 'POST',
          url: submission(reports, periods.created),
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.CREATED)
        const body = JSON.parse(response.payload)
        expect(body).toMatchObject({
          year: YEAR,
          cadence,
          period: periods.created,
          submissionNumber: 1,
          status: REPORT_STATUS.IN_PROGRESS,
          canRequestResubmission: false,
          createdAt: expect.any(String),
          createdBy: { position: expect.any(String) }
        })
        for (const key of NEVER_SERVED) {
          expect(body).not.toHaveProperty(key)
        }
        await server.laggingStores.timePassesBetweenRequests()
        const report = await fetchReportBySubmissionNumber(
          reportsRepository,
          numbersOf(registration),
          YEAR,
          /** @type {Cadence} */ (cadence),
          periods.created,
          1
        )
        expect(report?.status.currentStatus).toBe(REPORT_STATUS.IN_PROGRESS)
      })

      it('reads a report by its period, with no ids or internal fields', async () => {
        const response = await server.inject({
          method: 'GET',
          url: inProgress,
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        const body = JSON.parse(response.payload)
        expect(body).toMatchObject({
          year: YEAR,
          cadence,
          period: periods.inProgress,
          submissionNumber: 1,
          status: REPORT_STATUS.IN_PROGRESS,
          version: 1,
          ...SEEDED_CREATION
        })
        for (const key of NEVER_SERVED) {
          expect(body).not.toHaveProperty(key)
        }
      })

      it('serves a period with no report as a preview', async () => {
        const response = await server.inject({
          method: 'GET',
          url: submission(reports, periods.created),
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        const body = JSON.parse(response.payload)
        expect(body).toMatchObject({
          period: periods.created,
          submissionNumber: 1,
          status: 'not_started'
        })
        expect(body).not.toHaveProperty('source')
        expect(body).not.toHaveProperty('version')
        expect(body).not.toHaveProperty('createdAt')
        expect(body).not.toHaveProperty('createdBy')
      })

      it('serves no detail unless asked to', async () => {
        const response = await server.inject({
          method: 'GET',
          url: submitted,
          ...asServiceMaintainer()
        })

        expect(JSON.parse(response.payload)).not.toHaveProperty('detail')
      })

      it('expands a report with all of it but its database ids', async () => {
        const stored = await reportsRepository.findReportById(seeded.submitted)

        const response = await server.inject({
          method: 'GET',
          url: `${submitted}?expand=detail`,
          ...asServiceMaintainer()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        const { detail, ...resource } = JSON.parse(response.payload)
        expect(resource).toMatchObject({ status: REPORT_STATUS.SUBMITTED })
        const { id: _id, ...held } = stored
        expect(detail).toStrictEqual({
          ...JSON.parse(JSON.stringify(held)),
          details: expect.any(Object),
          canRequestResubmission: expect.any(Boolean)
        })
        expect(detail.status.submitted.by).toHaveProperty('id')
      })

      it('expands a preview with what it was generated from', async () => {
        const response = await server.inject({
          method: 'GET',
          url: `${submission(reports, periods.created)}?expand=detail`,
          ...asServiceMaintainer()
        })

        const { detail } = JSON.parse(response.payload)
        expect(detail).toMatchObject({
          operatorCategory: expect.any(String),
          diagnostics: expect.any(Object)
        })
        expect(detail).not.toHaveProperty('organisationId')
        expect(detail).not.toHaveProperty('registrationId')
      })

      it('refuses the expansion to an operator', async () => {
        const response = await server.inject({
          method: 'GET',
          url: `${submitted}?expand=detail`,
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      })

      it('refuses an expansion it does not offer', async () => {
        const response = await server.inject({
          method: 'GET',
          url: `${submitted}?expand=everything`,
          ...asServiceMaintainer()
        })

        expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      })

      it('expands only a read, not a command', async () => {
        const response = await server.inject({
          method: 'PATCH',
          url: `${inProgress}?expand=detail`,
          payload: { supportingInformation: 'Updated by number' },
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        expect(JSON.parse(response.payload)).not.toHaveProperty('detail')
      })

      it('says a stale report is stale, without ids', async () => {
        await reportsRepository.markActiveReportsStaleForSummaryLog({
          organisationNumber: numbersOf(registration).organisationNumber,
          registrationNumber: numbersOf(registration).registrationNumber,
          year: YEAR,
          summaryLogId: toSummaryLogFileId('sl-2'),
          uploadedAt: '2026-05-01T00:00:00.000Z'
        })
        await server.laggingStores.settled()

        const response = await server.inject({
          method: 'GET',
          url: inProgress,
          ...asOperator()
        })

        expect(JSON.parse(response.payload).stale).toStrictEqual({
          summaryLogChanged: { uploadedAt: '2026-05-01T00:00:00.000Z' }
        })
      })

      it('updates a report', async () => {
        const response = await server.inject({
          method: 'PATCH',
          url: inProgress,
          payload: { supportingInformation: 'Updated by number' },
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        await server.laggingStores.timePassesBetweenRequests()
        const report = await reportsRepository.findReportById(seeded.inProgress)
        expect(report.supportingInformation).toBe('Updated by number')
        const body = JSON.parse(response.payload)
        expect(body).toMatchObject({
          period: periods.inProgress,
          status: REPORT_STATUS.IN_PROGRESS,
          supportingInformation: 'Updated by number',
          version: 2,
          ...SEEDED_CREATION
        })
        for (const key of NEVER_SERVED) {
          expect(body).not.toHaveProperty(key)
        }
      })

      it("changes a report's status and serves the report", async () => {
        const response = await server.inject({
          method: 'POST',
          url: `${inProgress}/status`,
          payload: { status: REPORT_STATUS.READY_TO_SUBMIT, version: 1 },
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        await server.laggingStores.timePassesBetweenRequests()
        const report = await reportsRepository.findReportById(seeded.inProgress)
        expect(report.status.currentStatus).toBe(REPORT_STATUS.READY_TO_SUBMIT)
        expect(JSON.parse(response.payload)).toMatchObject({
          status: REPORT_STATUS.READY_TO_SUBMIT,
          version: 2,
          ...SEEDED_CREATION
        })
      })

      it('submits a report and says who submitted it', async () => {
        await reportsRepository.updateReportStatus({
          reportId: seeded.inProgress,
          version: 1,
          status: REPORT_STATUS.READY_TO_SUBMIT,
          slot: REPORT_STATUS_SLOT.READY,
          changedBy: { id: 'user-1', name: 'Alice', position: 'Officer' }
        })
        await server.laggingStores.settled()

        const response = await server.inject({
          method: 'POST',
          url: `${inProgress}/status`,
          payload: {
            status: REPORT_STATUS.SUBMITTED,
            version: 2,
            submissionDeclaredBy: 'Test User'
          },
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        const body = JSON.parse(response.payload)
        expect(body).toMatchObject({
          status: REPORT_STATUS.SUBMITTED,
          version: 3,
          submittedAt: expect.any(String),
          submittedBy: { position: expect.any(String) },
          ...SEEDED_CREATION
        })
        expect(body.submittedBy).not.toHaveProperty('id')
      })

      it('refuses to change a stale report, as on /v1', async () => {
        await reportsRepository.markActiveReportsStaleForSummaryLog({
          organisationNumber: numbersOf(registration).organisationNumber,
          registrationNumber: numbersOf(registration).registrationNumber,
          year: YEAR,
          summaryLogId: toSummaryLogFileId('sl-2'),
          uploadedAt: '2026-05-01T00:00:00.000Z'
        })

        const response = await server.inject({
          method: 'PATCH',
          url: inProgress,
          payload: { supportingInformation: 'Too late' },
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      })

      it('refuses to change a submitted report, as on /v1', async () => {
        const response = await server.inject({
          method: 'PATCH',
          url: submitted,
          payload: { supportingInformation: 'Too late' },
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      })

      it('refuses to unsubmit a report that is not submitted, as on /v1', async () => {
        const response = await server.inject({
          method: 'POST',
          url: `${inProgress}/unsubmit`,
          ...asServiceMaintainerWrite()
        })

        expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      })

      it('deletes a report', async () => {
        const response = await server.inject({
          method: 'DELETE',
          url: inProgress,
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.NO_CONTENT)
        await server.laggingStores.timePassesBetweenRequests()
        await expect(
          reportsRepository.findReportById(seeded.inProgress)
        ).rejects.toThrow()
      })

      it('unsubmits a report', async () => {
        const response = await server.inject({
          method: 'POST',
          url: `${submitted}/unsubmit`,
          ...asServiceMaintainerWrite()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        await server.laggingStores.timePassesBetweenRequests()
        const report = await reportsRepository.findReportById(seeded.submitted)
        expect(report.status.currentStatus).toBe(REPORT_STATUS.READY_TO_SUBMIT)
        const body = JSON.parse(response.payload)
        expect(body).toMatchObject({
          status: REPORT_STATUS.READY_TO_SUBMIT,
          ...SEEDED_CREATION
        })
        expect(body).not.toHaveProperty('submittedAt')
      })

      it('requests a resubmission and serves the report still submitted', async () => {
        const response = await server.inject({
          method: 'POST',
          url: `${submitted}/request-resubmission`,
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.OK)
        await server.laggingStores.timePassesBetweenRequests()
        const report = await reportsRepository.findReportById(seeded.submitted)
        expect(report.resubmissionRequired).toBeDefined()
        const body = JSON.parse(response.payload)
        expect(body).toMatchObject({
          status: REPORT_STATUS.SUBMITTED,
          ...SEEDED_CREATION,
          resubmissionRequired: {
            operatorRequested: {
              requestedAt: expect.any(String),
              requestedBy: { position: expect.any(String) }
            }
          }
        })
        expect(
          body.resubmissionRequired.operatorRequested.requestedBy
        ).not.toHaveProperty('id')
      })
    }
  )

  it('serves the PRN figures a PATCH stored on the next GET', async () => {
    const [, accreditedStream] = streams
    const period = 10
    await reportsRepository.createReport(
      buildCreateReportParams({
        ...numbersOf(accreditedRegistration),
        year: YEAR,
        cadence: 'monthly',
        period,
        ...COMPLETE_REPORT,
        prn: { issuedTonnage: 100, totalRevenue: 0, freeTonnage: 10 }
      })
    )
    const inProgress = submission(accreditedStream.reports, period)
    await server.laggingStores.settled()

    const patched = await server.inject({
      method: 'PATCH',
      url: inProgress,
      payload: { prnRevenue: 3000, freeTonnage: 0 },
      ...asOperator()
    })
    expect(patched.statusCode).toBe(StatusCodes.OK)
    await server.laggingStores.timePassesBetweenRequests()

    const response = await server.inject({
      method: 'GET',
      url: inProgress,
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const { prn } = JSON.parse(response.payload)
    expect(prn.totalRevenue).toBe(3000)
    expect(prn.freeTonnage).toBe(0)
  })

  it('serves a registered-only report without prn', async () => {
    const [registeredOnly] = streams

    const response = await server.inject({
      method: 'GET',
      url: submission(
        registeredOnly.reports,
        registeredOnly.periods.inProgress
      ),
      ...asOperator()
    })

    expect(JSON.parse(response.payload)).not.toHaveProperty('prn')
  })

  describe('for an operator accredited in July', () => {
    const registeredOnlyReports = `${registrations}/${REPROCESSOR_NUMBER}/reports/${YEAR}/quarterly`
    const accreditedReports = `${registrations}/${REPROCESSOR_NUMBER}/accreditations/${YEAR}/reports/monthly`

    /**
     * @param {Record<string, any>} registration
     * @param {object} [overrides]
     */
    const seedQ1 = async (registration, overrides = {}) => {
      await reportsRepository.createReport(
        buildCreateReportParams({
          ...numbersOf(registration),
          year: YEAR,
          cadence: 'quarterly',
          period: 1,
          ...overrides
        })
      )
      await server.laggingStores.settled()
    }

    it('creates a registered-only report for January to March, with no PRN figures', async () => {
      const response = await server.inject({
        method: 'POST',
        url: submission(registeredOnlyReports, 1),
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
      await server.laggingStores.timePassesBetweenRequests()
      const report = await fetchReportBySubmissionNumber(
        reportsRepository,
        numbersOf(accreditedRegistration),
        YEAR,
        'quarterly',
        1,
        1
      )
      expect(report).toMatchObject({ cadence: 'quarterly', prn: null })
    })

    it('previews a registered-only report as registered-only', async () => {
      const response = await server.inject({
        method: 'GET',
        url: submission(registeredOnlyReports, 2),
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      const preview = JSON.parse(response.payload)
      expect(preview).toMatchObject({ cadence: 'quarterly' })
      expect(preview).not.toHaveProperty('prn')
    })

    it('readies a registered-only report without PRN figures', async () => {
      await seedQ1(accreditedRegistration, {
        recyclingActivity: COMPLETE_REPORT.recyclingActivity
      })

      const response = await server.inject({
        method: 'POST',
        url: `${submission(registeredOnlyReports, 1)}/status`,
        payload: { status: REPORT_STATUS.READY_TO_SUBMIT, version: 1 },
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
    })

    it('takes the tonnage not exported on a registered-only exporter report', async () => {
      await seedQ1(accreditedExporter, {
        wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER,
        exportActivity: {
          overseasSites: [],
          unapprovedOverseasSites: [],
          totalTonnageExported: 0,
          tonnageReceivedNotExported: null,
          tonnageRefusedAtDestination: 0,
          tonnageStoppedDuringExport: 0,
          totalTonnageRefusedOrStopped: 0,
          tonnageRepatriated: 0
        }
      })

      const response = await server.inject({
        method: 'PATCH',
        url: submission(
          `${registrations}/${EXPORTER_NUMBER}/reports/${YEAR}/quarterly`,
          1
        ),
        payload: { tonnageNotExported: 5 },
        ...asOperator()
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
    })

    it.each(['GET', 'POST'])(
      'does not find an accredited report for June (%s)',
      async (method) => {
        const response = await server.inject({
          method,
          url: submission(accreditedReports, 6),
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      }
    )
  })

  describe('year calendar', () => {
    const calendar = (
      /** @type {string} */ number,
      /** @type {number} */ year = YEAR
    ) => ({
      method: /** @type {const} */ ('GET'),
      url: `${registrations}/${number}/reports/${year}/calendar`,
      ...asServiceMaintainer()
    })

    beforeEach(() => {
      vi.useFakeTimers({
        toFake: ['Date'],
        now: new Date('2027-01-02T12:00:00Z')
      })
      config.set('featureFlags.midYearStatusTransition', true)
    })

    afterEach(() => {
      vi.useRealTimers()
      config.reset('featureFlags.midYearStatusTransition')
    })

    it('serves only the current status, in whole periods, with mid-year status transition off', async () => {
      config.set('featureFlags.midYearStatusTransition', false)

      const response = await server.inject(calendar(REPROCESSOR_NUMBER))

      const body = JSON.parse(response.payload)
      expect(body).not.toHaveProperty('registeredOnly')
      expect(body.accredited.reportingPeriods[0]).toMatchObject({
        cadence: 'monthly',
        period: 7,
        startDate: '2026-07-01',
        endDate: '2026-07-31'
      })
      expect(body.accredited.reportingPeriods).toHaveLength(6)
    })

    it('leaves out a stored report for a month before the accreditation began', async () => {
      await reportsRepository.createReport(
        buildCreateReportParams({
          ...numbersOf(accreditedRegistration),
          year: YEAR,
          cadence: 'monthly',
          period: 3,
          ...COMPLETE_REPORT,
          prn: { issuedTonnage: 0, totalRevenue: 0, freeTonnage: 0 }
        })
      )

      const response = await server.inject(calendar(REPROCESSOR_NUMBER))

      expect(
        JSON.parse(response.payload).accredited.reportingPeriods.map(
          (/** @type {{ period: number }} */ { period }) => period
        )
      ).toEqual([7, 8, 9, 10, 11, 12])
    })

    it('serves registered-only periods only for a registered-only registration', async () => {
      const response = await server.inject(calendar(REGISTERED_ONLY_NUMBER))

      expect(response.statusCode).toBe(StatusCodes.OK)
      const body = JSON.parse(response.payload)
      expect(body.year).toBe(YEAR)
      expect(body).not.toHaveProperty('accredited')
      expect(body).not.toHaveProperty('cadence')
      expect(body.registeredOnly.reportingPeriods).toHaveLength(4)
      expect(body.registeredOnly.reportingPeriods[0]).toMatchObject({
        cadence: 'quarterly',
        startDate: '2026-02-01'
      })
    })

    it('splits an accredited registration at the accreditation start', async () => {
      const response = await server.inject(calendar(REPROCESSOR_NUMBER))

      const body = JSON.parse(response.payload)
      expect(body.registeredOnly.reportingPeriods.at(-1)).toMatchObject({
        period: 2,
        endDate: '2026-06-30'
      })
      expect(body.accredited.accreditationNumber).toBe(
        accredited.accreditationNumber
      )
      expect(
        body.accredited.reportingPeriods.map(
          (/** @type {{ period: number }} */ { period }) => period
        )
      ).toEqual([7, 8, 9, 10, 11, 12])
    })

    /**
     * The calendar's periods, read while checking that nothing in the body is
     * a database id or a null.
     * @param {string} [query]
     * @returns {Promise<Array<{ period: number, submissionNumber: number, report?: Record<string, unknown> }>>}
     */
    const servedPeriods = async (query = '') => {
      const response = await server.inject({
        ...calendar(REPROCESSOR_NUMBER),
        url: `${calendar(REPROCESSOR_NUMBER).url}${query}`
      })
      expect(response.statusCode).toBe(StatusCodes.OK)

      /** @type {Record<string, { reportingPeriods?: [] }>} */
      const body = JSON.parse(
        response.payload,
        (/** @type {string} */ key, /** @type {unknown} */ value) => {
          expect(key).not.toBe('id')
          expect(value).not.toBeNull()
          return value
        }
      )
      return Object.values(body).flatMap((kind) => kind.reportingPeriods ?? [])
    }

    const [, accreditedStream] = streams
    const accreditedSubmission = (/** @type {number} */ period) =>
      submission(accreditedStream.reports, period)

    it.each(['', '?expand=submissions'])(
      'serves a report only where there is one, and its submission only once submitted (%s)',
      async (query) => {
        const periods = await servedPeriods(query)

        expect(periods.find(({ period }) => period === 8)?.report).toEqual({
          status: REPORT_STATUS.SUBMITTED,
          submissionNumber: 1,
          submittedAt: expect.any(String),
          submittedBy: {
            name: expect.any(String),
            position: expect.any(String)
          }
        })
        expect(periods.find(({ period }) => period === 7)?.report).toEqual({
          status: REPORT_STATUS.IN_PROGRESS,
          submissionNumber: 1
        })
        expect(periods.find(({ period }) => period === 9)).not.toHaveProperty(
          'report'
        )
      }
    )

    it('serves no submission for a report unsubmitted since', async () => {
      await server.inject({
        method: 'POST',
        url: `${accreditedSubmission(8)}/unsubmit`,
        ...asServiceMaintainerWrite()
      })
      await server.laggingStores.timePassesBetweenRequests()

      const periods = await servedPeriods()

      expect(periods.find(({ period }) => period === 8)?.report).toEqual({
        status: REPORT_STATUS.READY_TO_SUBMIT,
        submissionNumber: 1
      })
    })

    it('serves an earlier submission when asked to expand them', async () => {
      await server.inject({
        method: 'POST',
        url: `${accreditedSubmission(8)}/request-resubmission`,
        ...asOperator()
      })
      await createAndSubmitReport(reportsRepository, server.laggingStores, {
        ...numbersOf(accreditedRegistration),
        year: YEAR,
        cadence: CADENCE.monthly,
        period: 8,
        submissionNumber: 2,
        prn: accreditedStream.prn
      })

      const periods = await servedPeriods('?expand=submissions')

      expect(
        periods
          .filter(({ period }) => period === 8)
          .map(({ report }) => report?.submissionNumber)
      ).toEqual([1, 2])
    })

    it('serves only the requested year', async () => {
      const response = await server.inject(calendar(REPROCESSOR_NUMBER, 2025))

      expect(JSON.parse(response.payload)).toEqual({ year: 2025 })
    })

    it('lists every submission when asked to expand them', async () => {
      const response = await server.inject({
        ...calendar(REGISTERED_ONLY_NUMBER),
        url: `${calendar(REGISTERED_ONLY_NUMBER).url}?expand=submissions`
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
    })

    it('refuses an expansion it does not offer', async () => {
      const response = await server.inject({
        ...calendar(REGISTERED_ONLY_NUMBER),
        url: `${calendar(REGISTERED_ONLY_NUMBER).url}?expand=everything`
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('rejects a year outside the supported range', async () => {
      const response = await server.inject(calendar(REPROCESSOR_NUMBER, 1999))

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 404 for a registration that belongs to another organisation', async () => {
      const underItsOwner = await server.inject({
        ...calendar(OTHER_ORGANISATION_REGISTRATION_NUMBER),
        url: `/organisations/${otherOrganisation.organisationNumber}/registrations/${OTHER_ORGANISATION_REGISTRATION_NUMBER}/reports/${YEAR}/calendar`
      })
      const underAnother = await server.inject(
        calendar(OTHER_ORGANISATION_REGISTRATION_NUMBER)
      )
      const registrationDoesNotExist = await server.inject(
        calendar('R26ER9999999999PL')
      )

      expect(underItsOwner.statusCode).toBe(StatusCodes.OK)
      expect(underAnother.statusCode).toBe(StatusCodes.NOT_FOUND)

      expect(JSON.parse(underAnother.payload).message).toBe(
        'Registration not found'
      )

      expect(registrationDoesNotExist.statusCode).toBe(StatusCodes.NOT_FOUND)
    })
  })

  it.each([
    [
      'an unknown organisation',
      `/organisations/999999/registrations/${REPROCESSOR_NUMBER}/reports/${YEAR}/quarterly/1/submissions/1`
    ],
    [
      'an unknown registration',
      `${registrations}/R26XX0000000000PL/reports/${YEAR}/quarterly/1/submissions/1`
    ],
    [
      'a year the registration has no accreditation for',
      `${registrations}/${REPROCESSOR_NUMBER}/accreditations/2027/reports/monthly/1/submissions/1`
    ],
    [
      'a registration with no accreditation',
      `${registrations}/${REGISTERED_ONLY_NUMBER}/accreditations/${YEAR}/reports/monthly/1/submissions/1`
    ],
    [
      'the year calendar of an unknown registration',
      `${registrations}/R26XX0000000000PL/reports/${YEAR}/calendar`
    ]
  ])('returns 404 for %s', async (_, url) => {
    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainer()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
  })

  it.each([
    [
      'a monthly report in the registered-only stream',
      `${registrations}/${REGISTERED_ONLY_NUMBER}/reports/${YEAR}/monthly/1/submissions/1`
    ],
    [
      'a quarterly report in the accredited stream',
      `${registrations}/${REPROCESSOR_NUMBER}/accreditations/${YEAR}/reports/quarterly/1/submissions/1`
    ]
  ])('rejects %s', async (_, url) => {
    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainer()
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
  })
})
