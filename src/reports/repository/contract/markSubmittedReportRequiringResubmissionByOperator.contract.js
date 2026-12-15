import { beforeEach, describe, expect } from 'vitest'
import {
  buildCreateReportParams,
  createAndSubmitReport,
  DEFAULT_CHANGED_BY,
  DEFAULT_ORG_NUMBER,
  DEFAULT_REG_NUMBER,
  DEFAULT_REPORT_YEAR,
  DEFAULT_REPORT_PERIOD
} from './test-data.js'

/**
 * @import { ReportsRepository } from '#reports/repository/port.js'
 */

const REQUESTED_AT = '2026-06-01T12:00:00.000Z'

const DEFAULT_PARAMS = {
  organisationNumber: DEFAULT_ORG_NUMBER,
  registrationNumber: DEFAULT_REG_NUMBER,
  year: DEFAULT_REPORT_YEAR,
  cadence: 'monthly',
  period: DEFAULT_REPORT_PERIOD,
  submissionNumber: 1,
  requestedBy: DEFAULT_CHANGED_BY,
  requestedAt: REQUESTED_AT
}

export const testMarkSubmittedReportRequiringResubmissionByOperatorBehaviour = (
  it
) => {
  describe('markSubmittedReportRequiringResubmissionByOperator', () => {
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

    it('flags the submitted report and returns it as written', async () => {
      const reportId = await createAndSubmitReport(repository, laggingStores)
      const submitted = await repository.findReportById(reportId)

      const result =
        await repository.markSubmittedReportRequiringResubmissionByOperator(
          DEFAULT_PARAMS
        )

      const flagged = {
        ...submitted,
        version: submitted.version + 1,
        resubmissionRequired: {
          operatorRequested: {
            requestedAt: REQUESTED_AT,
            requestedBy: DEFAULT_CHANGED_BY
          }
        }
      }
      expect(result).toEqual(flagged)
      await laggingStores.settled()

      expect(await repository.findReportById(reportId)).toEqual(flagged)
    })

    it('returns null on a second call — already flagged', async () => {
      await createAndSubmitReport(repository, laggingStores)

      const first =
        await repository.markSubmittedReportRequiringResubmissionByOperator(
          DEFAULT_PARAMS
        )
      expect(first).not.toBeNull()

      const second =
        await repository.markSubmittedReportRequiringResubmissionByOperator(
          DEFAULT_PARAMS
        )
      expect(second).toBeNull()
    })

    it('returns null when the report is not submitted', async () => {
      await repository.createReport(buildCreateReportParams())

      await laggingStores.settled()
      const result =
        await repository.markSubmittedReportRequiringResubmissionByOperator(
          DEFAULT_PARAMS
        )

      expect(result).toBeNull()
    })

    it('returns null when no report exists at the given submissionNumber', async () => {
      const result =
        await repository.markSubmittedReportRequiringResubmissionByOperator(
          DEFAULT_PARAMS
        )

      expect(result).toBeNull()
    })

    it('does not clobber an existing resubmissionRequired.closedPeriodRestated flag', async () => {
      const reportId = await createAndSubmitReport(repository, laggingStores)
      await repository.markSubmittedReportsRequiringResubmission({
        organisationNumber: DEFAULT_ORG_NUMBER,
        registrationNumber: DEFAULT_REG_NUMBER,
        summaryLogId: 'sl-restated',
        uploadedAt: '2026-05-01T00:00:00.000Z',
        periods: [
          {
            year: DEFAULT_REPORT_YEAR,
            cadence: 'monthly',
            period: DEFAULT_REPORT_PERIOD
          }
        ]
      })
      await laggingStores.settled()

      await repository.markSubmittedReportRequiringResubmissionByOperator(
        DEFAULT_PARAMS
      )
      await laggingStores.settled()

      const report = await repository.findReportById(reportId)
      expect(report.resubmissionRequired).toEqual({
        closedPeriodRestated: {
          uploadedAt: '2026-05-01T00:00:00.000Z',
          summaryLogId: 'sl-restated'
        },
        operatorRequested: {
          requestedAt: REQUESTED_AT,
          requestedBy: DEFAULT_CHANGED_BY
        }
      })
    })

    it('throws validation error for invalid input', async () => {
      await expect(
        repository.markSubmittedReportRequiringResubmissionByOperator({
          organisationNumber: '',
          registrationNumber: '',
          year: DEFAULT_REPORT_YEAR,
          cadence: 'monthly',
          period: DEFAULT_REPORT_PERIOD,
          submissionNumber: 1,
          requestedBy: DEFAULT_CHANGED_BY,
          requestedAt: ''
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })
  })
}

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
