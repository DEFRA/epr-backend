import { settled } from '#common/helpers/lagging-store.js'
import { MONTHLY_PERIODS } from '#root/reports/domain/period-labels.js'
import { toSummaryLogFileId } from '#domain/summary-logs/ids.js'
import { beforeEach, describe, expect } from 'vitest'
import {
  buildCreateReportParams,
  createAndSubmitReport,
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

    beforeEach(
      async (
        /** @type {{ reportsRepository: () => ReportsRepository }} */ {
          reportsRepository
        }
      ) => {
        repository = reportsRepository()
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
      const reportId = await createAndSubmitReport(repository)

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

      await settled()
      const report = await repository.findReportById(reportId)
      expect(report.resubmissionRequired).toEqual(expectedResubmission)
    })

    it('flags the latest submitted report of every affected period', async () => {
      const january = await createAndSubmitReport(repository)
      const february = await createAndSubmitReport(repository, {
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

      await settled()
      for (const reportId of [january, february]) {
        const report = await repository.findReportById(reportId)
        expect(report.resubmissionRequired).toEqual(expectedResubmission)
      }
    })

    it('does not touch submitted reports in periods that were not listed', async () => {
      await createAndSubmitReport(repository, {
        period: MONTHLY_PERIODS.January
      })
      const februaryId = await createAndSubmitReport(repository, {
        period: MONTHLY_PERIODS.February
      })

      const flagged = await callMark()

      expect(flagged.map((r) => r.period)).toEqual([MONTHLY_PERIODS.January])

      await settled()
      const february = await repository.findReportById(februaryId)
      expect(february.resubmissionRequired).toBeUndefined()
    })

    it('flags only the latest submission within a period', async () => {
      await createAndSubmitReport(repository, { submissionNumber: 1 })
      const latestId = await createAndSubmitReport(repository, {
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
      await settled()

      const report = await repository.findReportById(activeId)
      expect(report.resubmissionRequired).toBeUndefined()
    })

    it('is idempotent - second call with same summaryLogId returns []', async () => {
      await createAndSubmitReport(repository)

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
      await createAndSubmitReport(repository)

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
