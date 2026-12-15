import { beforeEach, describe, expect } from 'vitest'
import { REPORT_STATUS } from '#reports/domain/report-status.js'
import { MONTHLY_PERIODS } from '#reports/domain/period-labels.js'
import {
  buildCreateReportParams,
  createAndSubmitReport,
  DEFAULT_CHANGED_BY,
  DEFAULT_ORG_NUMBER,
  DEFAULT_REG_NUMBER,
  DEFAULT_REPORT_DUE_DATE,
  DEFAULT_REPORT_END_DATE,
  DEFAULT_REPORT_PERIOD,
  DEFAULT_REPORT_START_DATE,
  DEFAULT_REPORT_YEAR,
  NEXT_REPORT_YEAR,
  uniqueOrganisationNumber,
  uniqueRegistrationNumber
} from './test-data.js'

const DEFAULT_KEY = {
  organisationNumber: DEFAULT_ORG_NUMBER,
  registrationNumber: DEFAULT_REG_NUMBER,
  year: DEFAULT_REPORT_YEAR
}

export const testFindPeriodicReportBehaviour = (it) => {
  describe('findPeriodicReport', () => {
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

    it('returns null when no reports exist for org/reg/year', async () => {
      const result = await repository.findPeriodicReport(DEFAULT_KEY)

      expect(result).toBeNull()
    })

    it('does not return reports belonging to a different organisation', async () => {
      await repository.createReport(buildCreateReportParams())
      await laggingStores.settled()

      const result = await repository.findPeriodicReport({
        ...DEFAULT_KEY,
        organisationNumber: uniqueOrganisationNumber()
      })

      expect(result).toBeNull()
    })

    it('does not return reports belonging to a different registration', async () => {
      await repository.createReport(buildCreateReportParams())
      await laggingStores.settled()

      const result = await repository.findPeriodicReport({
        ...DEFAULT_KEY,
        registrationNumber: uniqueRegistrationNumber()
      })

      expect(result).toBeNull()
    })

    it('does not return reports belonging to a different year', async () => {
      await repository.createReport(buildCreateReportParams())
      await laggingStores.settled()

      const result = await repository.findPeriodicReport({
        ...DEFAULT_KEY,
        year: NEXT_REPORT_YEAR
      })

      expect(result).toBeNull()
    })

    it('returns the full periodic report document', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams()
      )
      await laggingStores.settled()

      const result = await repository.findPeriodicReport(DEFAULT_KEY)

      expect(result).toMatchObject({
        ...DEFAULT_KEY,
        reports: {
          monthly: {
            [DEFAULT_REPORT_PERIOD]: {
              current: {
                id: reportId,
                status: REPORT_STATUS.IN_PROGRESS,
                submissionNumber: 1,
                submittedAt: null,
                submittedBy: null
              },
              previousSubmissions: [],
              startDate: DEFAULT_REPORT_START_DATE,
              endDate: DEFAULT_REPORT_END_DATE,
              dueDate: DEFAULT_REPORT_DUE_DATE
            }
          }
        }
      })
    })

    it('includes slots from multiple periods in a single document', async () => {
      const { id: r1 } = await repository.createReport(
        buildCreateReportParams({ period: MONTHLY_PERIODS.January })
      )
      const { id: r2 } = await repository.createReport(
        buildCreateReportParams({ period: MONTHLY_PERIODS.February })
      )
      await laggingStores.settled()

      const result = await repository.findPeriodicReport(DEFAULT_KEY)

      expect(result).toMatchObject({
        ...DEFAULT_KEY,
        reports: {
          monthly: {
            [MONTHLY_PERIODS.January]: {
              current: {
                id: r1,
                status: REPORT_STATUS.IN_PROGRESS,
                submissionNumber: 1,
                submittedAt: null,
                submittedBy: null
              },
              previousSubmissions: [],
              startDate: DEFAULT_REPORT_START_DATE,
              endDate: DEFAULT_REPORT_END_DATE,
              dueDate: DEFAULT_REPORT_DUE_DATE
            },
            [MONTHLY_PERIODS.February]: {
              current: {
                id: r2,
                status: REPORT_STATUS.IN_PROGRESS,
                submissionNumber: 1,
                submittedAt: null,
                submittedBy: null
              },
              previousSubmissions: [],
              startDate: DEFAULT_REPORT_START_DATE,
              endDate: DEFAULT_REPORT_END_DATE,
              dueDate: DEFAULT_REPORT_DUE_DATE
            }
          }
        }
      })
    })

    it('reflects previousSubmissions when multiple reports are created with different submissionNumbers', async () => {
      const first = await createAndSubmitReport(repository, laggingStores, {
        period: MONTHLY_PERIODS.January
      })

      const { id: second } = await repository.createReport(
        buildCreateReportParams({
          period: MONTHLY_PERIODS.January,
          submissionNumber: 2
        })
      )
      await laggingStores.settled()

      const result = await repository.findPeriodicReport(DEFAULT_KEY)

      expect(result).toMatchObject({
        ...DEFAULT_KEY,
        reports: {
          monthly: {
            [MONTHLY_PERIODS.January]: {
              current: {
                id: second,
                status: REPORT_STATUS.IN_PROGRESS,
                submissionNumber: 2,
                submittedAt: null,
                submittedBy: null
              },
              previousSubmissions: [
                {
                  id: first,
                  status: REPORT_STATUS.SUBMITTED,
                  submissionNumber: 1,
                  submittedAt: expect.any(String),
                  submittedBy: DEFAULT_CHANGED_BY
                }
              ],
              startDate: DEFAULT_REPORT_START_DATE,
              endDate: DEFAULT_REPORT_END_DATE,
              dueDate: DEFAULT_REPORT_DUE_DATE
            }
          }
        }
      })
    })

    it('throws when registrationNumber is missing', async () => {
      await expect(
        repository.findPeriodicReport({
          organisationNumber: DEFAULT_ORG_NUMBER,
          year: DEFAULT_REPORT_YEAR
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })

    it('throws when year is missing', async () => {
      await expect(
        repository.findPeriodicReport({
          organisationNumber: DEFAULT_ORG_NUMBER,
          registrationNumber: DEFAULT_REG_NUMBER
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })
  })
}

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
