import { MONTHLY_PERIODS } from '#root/reports/domain/period-labels.js'
import {
  REPORT_STATUS,
  REPORT_STATUS_SLOT
} from '#reports/domain/report-status.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import { beforeEach, describe, expect } from 'vitest'
import {
  buildCreateReportParams,
  createAndSubmitReport,
  DEFAULT_CHANGED_BY,
  DEFAULT_ORG_NUMBER,
  DEFAULT_REG_NUMBER,
  DEFAULT_REPORT_YEAR
} from './test-data.js'

/**
 * @import { ReportsRepository } from '#reports/repository/port.js'
 */

const SL_ID = toSummaryLogFileId('sl-id-new-000000000000000000000002')
const UPLOADED_AT = '2026-06-01T12:00:00.000Z'

const period = (period, overrides = {}) => ({
  year: DEFAULT_REPORT_YEAR,
  cadence: 'monthly',
  period,
  ...overrides
})

const expectedResubmission = {
  closedPeriodRestated: {
    uploadedAt: UPLOADED_AT,
    summaryLogId: SL_ID
  }
}

export const testMarkSubmittedReportsRequiringResubmissionBehaviour = (it) => {
  describe('markSubmittedReportsRequiringResubmission', () => {
    let repository
    /** @type {Pick<LaggingStores, 'settled'>} */
    let laggingStores

    beforeEach(
      /** @param {{ reportsRepository: () => ReportsRepository, laggingStores: Pick<LaggingStores, 'settled'> }} fixture */ async ({
        reportsRepository,
        laggingStores: testLaggingStores
      }) => {
        repository = reportsRepository()
        laggingStores = testLaggingStores
      }
    )

    const callMark = (overrides = {}) =>
      repository.markSubmittedReportsRequiringResubmission({
        organisationNumber: DEFAULT_ORG_NUMBER,
        registrationNumber: DEFAULT_REG_NUMBER,
        summaryLogId: SL_ID,
        uploadedAt: UPLOADED_AT,
        periods: [period(MONTHLY_PERIODS.January)],
        ...overrides
      })

    it('flags the latest submitted report for an affected period', async () => {
      const reportId = await createAndSubmitReport(repository, laggingStores)

      const flagged = await callMark()

      expect(flagged).toHaveLength(1)
      expect(flagged[0]).toMatchObject({
        reportId,
        accreditationNumber: buildCreateReportParams().accreditationNumber,
        year: DEFAULT_REPORT_YEAR,
        cadence: 'monthly',
        period: MONTHLY_PERIODS.January,
        submissionNumber: 1,
        resubmissionRequired: expectedResubmission
      })

      await laggingStores.settled()
      const report = await repository.findReportById(reportId)
      expect(report.resubmissionRequired).toEqual(expectedResubmission)
    })

    it('flags the latest submitted report of every affected period', async () => {
      const january = await createAndSubmitReport(repository, laggingStores)
      const february = await createAndSubmitReport(repository, laggingStores, {
        period: MONTHLY_PERIODS.February
      })

      const flagged = await callMark({
        periods: [
          period(MONTHLY_PERIODS.January),
          period(MONTHLY_PERIODS.February)
        ]
      })

      expect(flagged.map((report) => report.reportId).sort()).toEqual(
        [january, february].sort()
      )

      await laggingStores.settled()
      const reports = await Promise.all(
        [january, february].map((id) => repository.findReportById(id))
      )

      expect(
        reports.map((report) => report.resubmissionRequired)
      ).toStrictEqual([expectedResubmission, expectedResubmission])
    })

    it('does not touch submitted reports in periods that were not listed', async () => {
      await createAndSubmitReport(repository, laggingStores, {
        period: MONTHLY_PERIODS.January
      })
      const februaryId = await createAndSubmitReport(
        repository,
        laggingStores,
        {
          period: MONTHLY_PERIODS.February
        }
      )

      const flagged = await callMark()

      expect(flagged.map((r) => r.period)).toEqual([MONTHLY_PERIODS.January])

      await laggingStores.settled()
      const february = await repository.findReportById(februaryId)
      expect(february.resubmissionRequired).toBeUndefined()
    })

    it('flags only the latest submission within a period', async () => {
      await createAndSubmitReport(repository, laggingStores, {
        submissionNumber: 1
      })
      const latestId = await createAndSubmitReport(repository, laggingStores, {
        submissionNumber: 2
      })

      const flagged = await callMark()

      expect(flagged).toHaveLength(1)
      expect(flagged[0]).toMatchObject({
        reportId: latestId,
        submissionNumber: 2
      })
    })

    it('does not touch active (non-submitted) reports', async () => {
      const { id: activeId } = await repository.createReport(
        buildCreateReportParams()
      )

      const flagged = await callMark()

      expect(flagged).toEqual([])
      await laggingStores.settled()

      const report = await repository.findReportById(activeId)
      expect(report.resubmissionRequired).toBeUndefined()
    })

    it('does not flag a report unsubmitted after the reads last caught up', async () => {
      const reportId = await createAndSubmitReport(repository, laggingStores)
      await repository.updateReportStatus({
        reportId,
        version: 3,
        status: REPORT_STATUS.READY_TO_SUBMIT,
        slot: REPORT_STATUS_SLOT.UNSUBMITTED,
        changedBy: DEFAULT_CHANGED_BY
      })

      const flagged = await callMark()

      expect(flagged).toEqual([])
      await laggingStores.settled()

      const report = await repository.findReportById(reportId)
      expect(report.resubmissionRequired).toBeUndefined()
    })

    it('is idempotent - second call with same summaryLogId returns []', async () => {
      await createAndSubmitReport(repository, laggingStores)

      const first = await callMark()
      expect(first).toHaveLength(1)

      const second = await callMark()
      expect(second).toEqual([])
    })

    it('returns [] when no submitted reports exist in the given periods', async () => {
      const flagged = await callMark()

      expect(flagged).toEqual([])
    })

    it('returns [] when no periods are given', async () => {
      await createAndSubmitReport(repository, laggingStores)

      const flagged = await callMark({ periods: [] })

      expect(flagged).toEqual([])
    })

    it('throws validation error for invalid input', async () => {
      await expect(
        repository.markSubmittedReportsRequiringResubmission({
          organisationNumber: '',
          registrationNumber: '',
          summaryLogId: '',
          uploadedAt: '',
          periods: []
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })
  })
}

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
