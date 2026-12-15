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
  NEXT_YEAR_REPORT,
  uniqueOrganisationNumber,
  uniqueRegistrationNumber
} from './test-data.js'

const TONNAGE_OVERRIDES = {
  recyclingActivity: {
    suppliers: [],
    totalTonnageReceived: 120,
    tonnageRecycled: 95.5,
    tonnageNotRecycled: 24.5
  },
  exportActivity: {
    overseasSites: [],
    unapprovedOverseasSites: [],
    totalTonnageExported: 40,
    tonnageReceivedNotExported: 8,
    tonnageRefusedAtDestination: 1.5,
    tonnageStoppedDuringExport: 2,
    totalTonnageRefusedOrStopped: 3.5,
    tonnageRepatriated: 0.5
  },
  wasteSent: {
    tonnageSentToReprocessor: 50,
    tonnageSentToExporter: 20,
    tonnageSentToAnotherSite: 10,
    finalDestinations: []
  },
  prn: {
    issuedTonnage: 80,
    totalRevenue: 40000,
    averagePricePerTonne: 500,
    freeTonnage: 0
  },
  supportingInformation: 'Test note'
}

export const testFindAllPeriodicReportsBehaviour = (it) => {
  describe('findAllPeriodicReports', () => {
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

    it('returns empty array when no reports exist', async () => {
      const result = await repository.findAllPeriodicReports()

      expect(result).toEqual([])
    })

    it('returns the periodic report document for a single org/registration', async () => {
      const { id: reportId } = await repository.createReport(
        buildCreateReportParams(TONNAGE_OVERRIDES)
      )
      await laggingStores.settled()

      const [result] = await repository.findAllPeriodicReports()

      expect(result).toEqual({
        organisationNumber: DEFAULT_ORG_NUMBER,
        registrationNumber: DEFAULT_REG_NUMBER,
        year: DEFAULT_REPORT_YEAR,
        reports: {
          monthly: {
            [DEFAULT_REPORT_PERIOD]: {
              current: {
                id: reportId,
                status: REPORT_STATUS.IN_PROGRESS,
                submissionNumber: 1,
                submittedAt: null,
                submittedBy: null,
                resubmissionRequired: null,
                recyclingActivity: {
                  totalTonnageReceived: 120,
                  tonnageRecycled: 95.5,
                  tonnageNotRecycled: 24.5
                },
                exportActivity: {
                  totalTonnageExported: 40,
                  tonnageReceivedNotExported: 8,
                  tonnageRefusedAtDestination: 1.5,
                  tonnageStoppedDuringExport: 2,
                  tonnageRepatriated: 0.5
                },
                wasteSent: {
                  tonnageSentToReprocessor: 50,
                  tonnageSentToExporter: 20,
                  tonnageSentToAnotherSite: 10
                },
                prn: {
                  issuedTonnage: 80,
                  freeTonnage: 0,
                  totalRevenue: 40000,
                  averagePricePerTonne: 500
                },
                supportingInformation: 'Test note'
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

    it('returns reports across multiple org/registration pairs', async () => {
      await repository.createReport(buildCreateReportParams())
      const altOrganisationNumber = uniqueOrganisationNumber()
      await repository.createReport(
        buildCreateReportParams({
          organisationNumber: altOrganisationNumber,
          registrationNumber: uniqueRegistrationNumber()
        })
      )
      await laggingStores.settled()

      const result = await repository.findAllPeriodicReports()

      expect(result).toHaveLength(2)
      expect(result.map((r) => r.organisationNumber)).toEqual(
        expect.arrayContaining([DEFAULT_ORG_NUMBER, altOrganisationNumber])
      )
    })

    it('moves submitted report to previousSubmissions and embeds submittedAt/submittedBy', async () => {
      const submittedId = await createAndSubmitReport(
        repository,
        laggingStores,
        {
          period: MONTHLY_PERIODS.January,
          ...TONNAGE_OVERRIDES
        }
      )
      const { id: newId } = await repository.createReport(
        buildCreateReportParams({
          period: MONTHLY_PERIODS.January,
          submissionNumber: 2,
          ...TONNAGE_OVERRIDES
        })
      )
      await laggingStores.settled()

      const [result] = await repository.findAllPeriodicReports()
      const slot = result.reports.monthly[MONTHLY_PERIODS.January]

      expect(slot.current).toStrictEqual({
        id: newId,
        status: REPORT_STATUS.IN_PROGRESS,
        submissionNumber: 2,
        submittedAt: null,
        submittedBy: null,
        resubmissionRequired: null,
        recyclingActivity: {
          totalTonnageReceived: 120,
          tonnageRecycled: 95.5,
          tonnageNotRecycled: 24.5
        },
        exportActivity: {
          totalTonnageExported: 40,
          tonnageReceivedNotExported: 8,
          tonnageRefusedAtDestination: 1.5,
          tonnageStoppedDuringExport: 2,
          tonnageRepatriated: 0.5
        },
        wasteSent: {
          tonnageSentToReprocessor: 50,
          tonnageSentToExporter: 20,
          tonnageSentToAnotherSite: 10
        },
        prn: {
          issuedTonnage: 80,
          freeTonnage: 0,
          totalRevenue: 40000,
          averagePricePerTonne: 500
        },
        supportingInformation: 'Test note'
      })
      expect(slot.previousSubmissions).toStrictEqual([
        {
          id: submittedId,
          status: REPORT_STATUS.SUBMITTED,
          submissionNumber: 1,
          submittedAt: expect.any(String),
          submittedBy: DEFAULT_CHANGED_BY,
          resubmissionRequired: null,
          recyclingActivity: {
            totalTonnageReceived: 120,
            tonnageRecycled: 95.5,
            tonnageNotRecycled: 24.5
          },
          exportActivity: {
            totalTonnageExported: 40,
            tonnageReceivedNotExported: 8,
            tonnageRefusedAtDestination: 1.5,
            tonnageStoppedDuringExport: 2,
            tonnageRepatriated: 0.5
          },
          wasteSent: {
            tonnageSentToReprocessor: 50,
            tonnageSentToExporter: 20,
            tonnageSentToAnotherSite: 10
          },
          prn: {
            issuedTonnage: 80,
            freeTonnage: 0,
            totalRevenue: 40000,
            averagePricePerTonne: 500
          },
          supportingInformation: 'Test note'
        }
      ])
    })

    it('groups multiple periods for the same org/registration into one document', async () => {
      await repository.createReport(
        buildCreateReportParams({ period: MONTHLY_PERIODS.January })
      )
      await repository.createReport(
        buildCreateReportParams({ period: MONTHLY_PERIODS.February })
      )
      await laggingStores.settled()

      const [doc] = await repository.findAllPeriodicReports()

      expect(Object.keys(doc.reports.monthly)).toEqual(
        expect.arrayContaining([
          String(MONTHLY_PERIODS.January),
          String(MONTHLY_PERIODS.February)
        ])
      )
    })

    it('returns separate documents for the same org/registration across different years', async () => {
      await repository.createReport(
        buildCreateReportParams({ period: MONTHLY_PERIODS.January })
      )
      await repository.createReport(
        buildCreateReportParams({
          ...NEXT_YEAR_REPORT,
          period: MONTHLY_PERIODS.January
        })
      )
      await laggingStores.settled()

      const result = await repository.findAllPeriodicReports()

      expect(result).toHaveLength(2)
      expect(result.map((r) => r.year)).toEqual(
        expect.arrayContaining([DEFAULT_REPORT_YEAR, NEXT_REPORT_YEAR])
      )
      result.forEach((doc) => {
        expect(doc.organisationNumber).toBe(DEFAULT_ORG_NUMBER)
        expect(doc.registrationNumber).toBe(DEFAULT_REG_NUMBER)
        expect(Object.keys(doc.reports.monthly)).toContain(
          String(MONTHLY_PERIODS.January)
        )
      })
    })

    it('surfaces resubmissionRequired on the latest submitted report', async () => {
      await createAndSubmitReport(repository, laggingStores)
      await repository.markSubmittedReportsRequiringResubmission({
        organisationNumber: DEFAULT_ORG_NUMBER,
        registrationNumber: DEFAULT_REG_NUMBER,
        summaryLogId: 'sl-resub',
        uploadedAt: '2026-06-01T12:00:00.000Z',
        periods: [
          {
            year: DEFAULT_REPORT_YEAR,
            cadence: 'monthly',
            period: DEFAULT_REPORT_PERIOD
          }
        ]
      })
      await laggingStores.settled()

      const [result] = await repository.findAllPeriodicReports()
      const slot = result.reports.monthly[DEFAULT_REPORT_PERIOD]

      expect(slot.current.resubmissionRequired).toEqual({
        closedPeriodRestated: {
          uploadedAt: '2026-06-01T12:00:00.000Z',
          summaryLogId: 'sl-resub'
        }
      })
    })
  })
}

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
