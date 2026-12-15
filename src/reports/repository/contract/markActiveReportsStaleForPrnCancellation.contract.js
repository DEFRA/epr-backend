import { beforeEach, describe, expect } from 'vitest'
import {
  buildCreateReportParams,
  createAndSubmitReport,
  DEFAULT_ORG_NUMBER,
  DEFAULT_REG_NUMBER,
  DEFAULT_REPORT_YEAR,
  DEFAULT_REPORT_PERIOD
} from './test-data.js'

const PRN_ID = 'prn-id-000000000000000000000001'
const OCCURRED_AT = '2026-06-01T12:00:00.000Z'

const DEFAULT_PARAMS = {
  organisationNumber: DEFAULT_ORG_NUMBER,
  registrationNumber: DEFAULT_REG_NUMBER,
  year: DEFAULT_REPORT_YEAR,
  cadence: 'monthly',
  period: DEFAULT_REPORT_PERIOD,
  prnId: PRN_ID,
  occurredAt: OCCURRED_AT
}

export const testMarkActiveReportsStaleForPrnCancellationBehaviour = (it) => {
  describe('markActiveReportsStaleForPrnCancellation', () => {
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

    it('marks the active report for the period stale and returns per-report result', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )

      await laggingStores.settled()
      const reportsMarkedStale =
        await repository.markActiveReportsStaleForPrnCancellation(
          DEFAULT_PARAMS
        )

      expect(reportsMarkedStale).toHaveLength(1)
      expect(reportsMarkedStale[0]).toMatchObject({
        reportId,
        accreditationNumber: buildCreateReportParams().accreditationNumber,
        year: DEFAULT_REPORT_YEAR,
        cadence: 'monthly',
        period: DEFAULT_REPORT_PERIOD,
        submissionNumber: expect.any(Number),
        stale: {
          prnCancelled: {
            occurredAt: OCCURRED_AT,
            prnId: PRN_ID
          }
        }
      })
    })

    it('flags and returns a report that no read has caught up with yet', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )

      const reportsMarkedStale =
        await repository.markActiveReportsStaleForPrnCancellation(
          DEFAULT_PARAMS
        )

      expect(reportsMarkedStale.map((report) => report.reportId)).toEqual([
        reportId
      ])
    })

    it('returns [] when no active report exists for the period', async () => {
      const reportsMarkedStale =
        await repository.markActiveReportsStaleForPrnCancellation(
          DEFAULT_PARAMS
        )

      expect(reportsMarkedStale).toEqual([])
    })

    it('does not touch submitted reports', async () => {
      const reportId = await createAndSubmitReport(repository, laggingStores)

      const reportsMarkedStale =
        await repository.markActiveReportsStaleForPrnCancellation(
          DEFAULT_PARAMS
        )

      expect(reportsMarkedStale).toEqual([])
      await laggingStores.settled()
      const report = await repository.findReportById(reportId)
      expect(report.stale).toBeUndefined()
    })

    it('is idempotent — second call with same prnId returns []', async () => {
      await repository.createReport(buildCreateReportParams())

      await laggingStores.settled()
      const first =
        await repository.markActiveReportsStaleForPrnCancellation(
          DEFAULT_PARAMS
        )
      expect(first).toHaveLength(1)

      const second =
        await repository.markActiveReportsStaleForPrnCancellation(
          DEFAULT_PARAMS
        )
      expect(second).toEqual([])
    })

    it('does not overwrite the first PRN when a different PRN is cancelled afterwards', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )

      await laggingStores.settled()
      const first =
        await repository.markActiveReportsStaleForPrnCancellation(
          DEFAULT_PARAMS
        )
      expect(first).toHaveLength(1)

      const second = await repository.markActiveReportsStaleForPrnCancellation({
        ...DEFAULT_PARAMS,
        prnId: 'prn-id-000000000000000000000002',
        occurredAt: '2026-06-02T12:00:00.000Z'
      })
      expect(second).toEqual([])
      await laggingStores.settled()

      const report = await repository.findReportById(reportId)
      expect(report.stale.prnCancelled).toEqual({
        occurredAt: OCCURRED_AT,
        prnId: PRN_ID
      })
    })

    it('does not clobber an existing stale.summaryLogChanged flag', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )
      await laggingStores.settled()
      await repository.markActiveReportsStaleForSummaryLog({
        organisationNumber: DEFAULT_ORG_NUMBER,
        registrationNumber: DEFAULT_REG_NUMBER,
        year: DEFAULT_REPORT_YEAR,
        summaryLogId: 'sl-new',
        uploadedAt: '2026-05-01T00:00:00.000Z'
      })

      await repository.markActiveReportsStaleForPrnCancellation(DEFAULT_PARAMS)
      await laggingStores.settled()

      const report = await repository.findReportById(reportId)
      expect(report.stale).toMatchObject({
        summaryLogChanged: {
          uploadedAt: '2026-05-01T00:00:00.000Z',
          summaryLogId: 'sl-new'
        },
        prnCancelled: {
          occurredAt: OCCURRED_AT,
          prnId: PRN_ID
        }
      })
    })

    it('throws validation error for invalid input', async () => {
      await expect(
        repository.markActiveReportsStaleForPrnCancellation({
          organisationNumber: '',
          registrationNumber: '',
          year: DEFAULT_REPORT_YEAR,
          cadence: 'monthly',
          period: DEFAULT_REPORT_PERIOD,
          prnId: '',
          occurredAt: ''
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })
  })
}

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
