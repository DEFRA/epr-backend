import { MONTHLY_PERIODS } from '#root/reports/domain/period-labels.js'
import { beforeEach, describe, expect } from 'vitest'
import {
  buildCreateReportParams,
  createAndSubmitReport,
  DEFAULT_ORG_NUMBER,
  DEFAULT_REG_NUMBER,
  DEFAULT_REPORT_YEAR,
  NEXT_YEAR_REPORT
} from './test-data.js'

const SL_ID = 'sl-id-new-000000000000000000000001'
const UPLOADED_AT = '2026-06-01T12:00:00.000Z'

const DEFAULT_PARAMS = {
  organisationNumber: DEFAULT_ORG_NUMBER,
  registrationNumber: DEFAULT_REG_NUMBER,
  year: DEFAULT_REPORT_YEAR,
  summaryLogId: SL_ID,
  uploadedAt: UPLOADED_AT
}

export const testMarkActiveReportsStaleForSummaryLogBehaviour = (it) => {
  describe('markActiveReportsStaleForSummaryLog', () => {
    let repository
    /** @type {Pick<LaggingStores, 'settled'>} */
    let laggingStores

    beforeEach(
      /** @param {{ reportsRepository: import('../port.js').ReportsRepositoryFactory, laggingStores: Pick<LaggingStores, 'settled'> }} fixture */ async ({
        reportsRepository,
        laggingStores: testLaggingStores
      }) => {
        repository = reportsRepository()
        laggingStores = testLaggingStores
      }
    )

    it('marks active reports stale and returns per-report result', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )

      await laggingStores.settled()
      const reportsMarkedStale =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)

      expect(reportsMarkedStale).toHaveLength(1)
      expect(reportsMarkedStale[0]).toMatchObject({
        reportId,
        accreditationNumber: buildCreateReportParams().accreditationNumber,
        year: expect.any(Number),
        cadence: expect.any(String),
        period: expect.any(Number),
        submissionNumber: expect.any(Number),
        stale: {
          summaryLogChanged: {
            uploadedAt: UPLOADED_AT,
            summaryLogId: SL_ID
          }
        }
      })
    })

    it('marks every active report of the year stale and returns each once', async () => {
      const { id: january } = await repository.createReport(
        buildCreateReportParams()
      )
      const { id: february } = await repository.createReport(
        buildCreateReportParams({ period: MONTHLY_PERIODS.February })
      )
      await repository.createReport(buildCreateReportParams(NEXT_YEAR_REPORT))
      await createAndSubmitReport(repository, laggingStores, {
        period: MONTHLY_PERIODS.March
      })

      const reportsMarkedStale =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)

      expect(
        reportsMarkedStale.map((report) => report.reportId).sort()
      ).toEqual([january, february].sort())

      await laggingStores.settled()
      const reports = await Promise.all(
        [january, february].map((id) => repository.findReportById(id))
      )

      expect(
        reports.map((report) => report.stale.summaryLogChanged)
      ).toStrictEqual([
        { uploadedAt: UPLOADED_AT, summaryLogId: SL_ID },
        { uploadedAt: UPLOADED_AT, summaryLogId: SL_ID }
      ])
    })

    it('flags and returns a report that no read has caught up with yet', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )

      const reportsMarkedStale =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)

      expect(reportsMarkedStale.map((report) => report.reportId)).toEqual([
        reportId
      ])
    })

    it('returns [] when no active reports exist', async () => {
      const reportsMarkedStale =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)

      expect(reportsMarkedStale).toEqual([])
    })

    it('does not mark stale an active report for a different year', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams(NEXT_YEAR_REPORT)
      )

      await laggingStores.settled()
      const reportsMarkedStale =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)

      expect(reportsMarkedStale).toEqual([])
      await laggingStores.settled()
      const report = await repository.findReportById(reportId)
      expect(report.stale).toBeUndefined()
    })

    it('does not touch submitted reports', async () => {
      const reportId = await createAndSubmitReport(repository, laggingStores)

      const reportsMarkedStale =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)

      expect(reportsMarkedStale).toEqual([])
      await laggingStores.settled()
      const report = await repository.findReportById(reportId)
      expect(report.stale).toBeUndefined()
    })

    it('is idempotent — second call with same summaryLogId returns []', async () => {
      await repository.createReport(buildCreateReportParams())

      await laggingStores.settled()
      const first =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)
      expect(first).toHaveLength(1)

      const second =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)
      expect(second).toEqual([])
    })

    it('does not overwrite the first summary log when a different one is uploaded afterwards', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )

      await laggingStores.settled()
      const first =
        await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)
      expect(first).toHaveLength(1)

      const second = await repository.markActiveReportsStaleForSummaryLog({
        ...DEFAULT_PARAMS,
        summaryLogId: 'sl-id-new-000000000000000000000002',
        uploadedAt: '2026-06-02T12:00:00.000Z'
      })
      expect(second).toEqual([])
      await laggingStores.settled()

      const report = await repository.findReportById(reportId)
      expect(report.stale.summaryLogChanged).toEqual({
        uploadedAt: UPLOADED_AT,
        summaryLogId: SL_ID
      })
    })

    it('skips reports whose source.summaryLogId matches the given summaryLogId', async () => {
      // Default source.summaryLogId is 'sl-1' (see test-data.js buildCreateReportParams)
      await repository.createReport(buildCreateReportParams())

      await laggingStores.settled()
      const reportsMarkedStale =
        await repository.markActiveReportsStaleForSummaryLog({
          ...DEFAULT_PARAMS,
          summaryLogId: 'sl-1'
        })

      expect(reportsMarkedStale).toEqual([])
    })

    it('does not clobber an existing stale.prnCancelled flag', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )
      await laggingStores.settled()
      await repository.markActiveReportsStaleForPrnCancellation({
        organisationNumber: DEFAULT_ORG_NUMBER,
        registrationNumber: DEFAULT_REG_NUMBER,
        year: 2024,
        cadence: 'monthly',
        period: 1,
        prnId: 'prn-1',
        occurredAt: '2026-05-01T00:00:00.000Z'
      })

      await repository.markActiveReportsStaleForSummaryLog(DEFAULT_PARAMS)
      await laggingStores.settled()

      const report = await repository.findReportById(reportId)
      expect(report.stale).toMatchObject({
        summaryLogChanged: { uploadedAt: UPLOADED_AT, summaryLogId: SL_ID },
        prnCancelled: { occurredAt: '2026-05-01T00:00:00.000Z', prnId: 'prn-1' }
      })
    })

    it('throws validation error for invalid input', async () => {
      await expect(
        repository.markActiveReportsStaleForSummaryLog({
          ...DEFAULT_PARAMS,
          organisationNumber: '',
          registrationNumber: '',
          summaryLogId: '',
          uploadedAt: ''
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })

    it('throws validation error without a year', async () => {
      await expect(
        repository.markActiveReportsStaleForSummaryLog({
          ...DEFAULT_PARAMS,
          year: undefined
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })
  })
}

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
