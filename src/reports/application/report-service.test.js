import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { generateAllPeriodsForYear } from '#reports/domain/generate-reporting-periods.js'
import { toYear } from '#common/helpers/dates/year.js'
import {
  accreditationsByYear,
  buildReadExporterAccreditation,
  buildReadExporterRegistration
} from '#organisation-read-model/test-support.js'
import { ObjectId } from 'mongodb'
import { partialMock } from '#test/type-helpers.js'
import { calendarDate } from '#common/helpers/date-formatter.js'
import {
  REPORT_STATUS,
  REPORT_STATUS_SLOT
} from '#reports/domain/report-status.js'
import { createInMemoryReportsRepository } from '#reports/repository/inmemory.js'
import { buildCreateReportParams } from '#reports/test-support.js'
import { buildSummaryLogRowStateEntry } from '#waste-records/test-support.js'
import { PRN_STATUS } from '#packaging-recycling-notes/index.js'
import {
  buildAwaitingAcceptancePrn,
  underAccreditation,
  createInMemoryPackagingRecyclingNotesRepository
} from '#packaging-recycling-notes/test-support.js'
import {
  fetchOrGenerateReportForPeriod,
  createReportForPeriod,
  fetchReportBySubmissionNumber,
  createReportsService,
  withResubmissionEligibility
} from './report-service.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { MAX_ISSUES_REPORTED } from './report-mandatory/assert-report-data-complete.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import {
  emptySummaryLogStores,
  submitSummaryLog
} from '#vite/helpers/submit-summary-log.js'
import { CADENCE } from '#reports/domain/cadence.js'

/** @type {LaggingStores} */
let laggingStores

beforeEach(() => {
  laggingStores = createLaggingStores()
})

const ACCREDITATION_NUMBER = toAccreditationNumber('A24ER5000000001PL')

/**
 * @import { AccreditationNumber } from '#domain/organisations/numbers.js'
 * @import { ReprocessorAccreditation, ReprocessorRegistration } from '#organisation-read-model/index.js'
 * @import { ReportRegistration } from '#reports/domain/operator-category.js'
 * @import { Year } from '#common/helpers/dates/year.js'
 * @import { RegistrationKey } from '#reports/repository/port.js'
 * @import { SummaryLogsRepository } from '#summary-logs/repository/port.js'
 * @import { SummaryLogStores } from '#vite/helpers/submit-summary-log.js'
 * @import { SummaryLogRowStateEntry } from '#waste-records/index.js'
 */

const SUMMARY_LOG_ID = 'sl-1'
const SUBMITTED_AT = '2024-01-15T00:00:00.000Z'

// Summary logs and PRNs are still stored under ids.
const LEDGER_IDS = {
  organisationId: new ObjectId().toString(),
  registrationId: new ObjectId().toString(),
  accreditationId: new ObjectId().toString()
}

/**
 * @param {AccreditationNumber} [accreditationNumber]
 * @param {Year} [year]
 * @returns {ReprocessorAccreditation}
 */
const readModelAccreditation = (
  accreditationNumber = ACCREDITATION_NUMBER,
  year = toYear(2024)
) => ({
  accreditationNumber,
  prnIssuance: { tonnageBand: 'over_10000' },
  status: {
    current: 'approved',
    lastUpdatedAt: '2025-01-01T00:00:00.000Z',
    timeline: [{ status: 'approved', at: '2025-01-01T00:00:00.000Z' }]
  },
  year
})

/**
 * @param {Partial<ReprocessorRegistration>} [overrides]
 * @returns {ReprocessorRegistration}
 */
const readModelRegistration = (overrides = {}) =>
  partialMock({
    material: 'plastic',
    wasteProcessingType: 'reprocessor',
    site: {
      address: {
        line1: '1 Recycling Lane',
        town: 'Greenville',
        postcode: 'GR1 1AA'
      }
    },
    accreditations: accreditationsByYear(readModelAccreditation()),
    ...overrides
  })

const buildReceivedEntry = (overrides = {}) =>
  buildSummaryLogRowStateEntry({
    rowId: 'row-1',
    wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
    data: {
      SUPPLIER_NAME: 'Supplier A',
      ACTIVITIES_CARRIED_OUT_BY_SUPPLIER: 'Reprocessor',
      TONNAGE_RECEIVED_FOR_RECYCLING: 100,
      DATE_RECEIVED_FOR_REPROCESSING: '2024-01-10',
      FINAL_DESTINATION_NAME: 'Dest A',
      FINAL_DESTINATION_FACILITY_TYPE: 'Reprocessor',
      TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON: 50,
      DATE_LOAD_LEFT_SITE: '2024-01-12',
      ...overrides
    }
  })

/**
 * @typedef {{ key: RegistrationKey, reportRegistration: ReportRegistration }} ReportStream
 */

/**
 * The stream a report reads: the report key's numbers, the registration's
 * current accreditation and the report's year.
 *
 * @param {ReportStream & { year: Year }} params
 */
const reportLedger = ({
  key,
  reportRegistration: { accreditation },
  year
}) => ({
  ...LEDGER_IDS,
  accreditationId: accreditation === null ? null : LEDGER_IDS.accreditationId,
  ...key,
  accreditationNumber: accreditation?.accreditationNumber ?? null,
  year
})

/**
 * Seeds `entries` as the state at the latest submitted summary log for the
 * report's year. An empty `entries` leaves the year without a submission.
 *
 * @param {ReportStream & { year: Year }} params
 * @param {SummaryLogRowStateEntry[]} entries
 * @returns {Promise<SummaryLogStores>}
 */
const seedState = async (params, entries) => {
  const stores = emptySummaryLogStores()
  if (entries.length > 0) {
    await submitSummaryLog(stores, reportLedger(params), {
      fileId: SUMMARY_LOG_ID,
      submittedAt: SUBMITTED_AT,
      entries
    })
  }
  return stores
}

const createPrnRepo = (initialData = []) =>
  createInMemoryPackagingRecyclingNotesRepository(initialData)(
    /** @type {any} */ (null)
  )

/**
 * A PRN repository holding `prns`, created through it in order, each of which
 * can be read by the time it is returned.
 *
 * @param {...Omit<import('#packaging-recycling-notes/domain/model.js').PackagingRecyclingNote, 'id'>} prns
 */
const seedPrnRepo = async (...prns) => {
  const prnRepo = createInMemoryPackagingRecyclingNotesRepository(
    [],
    [],
    laggingStores
  )(/** @type {any} */ (null))
  for (const prn of prns) {
    await prnRepo.create(prn)
  }
  await laggingStores.settled()
  return prnRepo
}

const defaultParams = () => {
  const registration = readModelRegistration()
  const key = {
    organisationNumber: toOrganisationNumber('500123'),
    registrationNumber: toRegistrationNumber('R25SR500010912PL')
  }
  return {
    key,
    numbers: key,
    /** @type {ReportRegistration} */
    reportRegistration: {
      registration,
      accreditation: registration.accreditations[toYear(2024)]
    },
    year: toYear(2024),
    cadenceAccreditation: {
      cadence: CADENCE.monthly,
      accreditationNumber: ACCREDITATION_NUMBER
    },
    period: 1,
    submissionNumber: 1,
    requiredPeriods: generateAllPeriodsForYear('monthly', toYear(2024))
  }
}

describe('report-service', () => {
  describe('fetchOrGenerateReportForPeriod', () => {
    it('returns computed report when no stored report exists', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const packagingRecyclingNotesRepository = createPrnRepo()
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [])

      await laggingStores.settled()
      const report = await fetchOrGenerateReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params
      })

      expect(report.recyclingActivity).toBeDefined()
      expect(report.wasteSent).toBeDefined()
      expect(report).not.toHaveProperty('id')
    })

    it("reads each report's summary log from its own year when a registered-only registration submits in two years", async () => {
      const registration = readModelRegistration({ accreditations: {} })
      /** @param {number} year @param {number} quarter */
      const paramsFor = (year, quarter) => ({
        ...defaultParams(),
        reportRegistration: { registration, accreditation: null },
        cadenceAccreditation: {
          cadence: CADENCE.quarterly,
          accreditationNumber: null
        },
        year: toYear(year),
        period: quarter,
        requiredPeriods: generateAllPeriodsForYear('quarterly', toYear(year))
      })
      const stores = emptySummaryLogStores()

      await submitSummaryLog(stores, reportLedger(paramsFor(2025, 4)), {
        fileId: 'sl-2025',
        submittedAt: '2026-01-05T00:00:00.000Z',
        entries: [
          buildReceivedEntry({
            SUPPLIER_NAME: 'December Supplier',
            MONTH_RECEIVED_FOR_REPROCESSING: '2025-12'
          })
        ]
      })
      await submitSummaryLog(stores, reportLedger(paramsFor(2026, 1)), {
        fileId: 'sl-2026',
        submittedAt: '2026-02-05T00:00:00.000Z',
        entries: [
          buildReceivedEntry({
            SUPPLIER_NAME: 'January Supplier',
            MONTH_RECEIVED_FOR_REPROCESSING: '2026-01'
          })
        ]
      })

      /** @param {number} year @param {number} quarter */
      const generate = async (year, quarter) => {
        const { source, recyclingActivity } =
          /** @type {import('#reports/domain/aggregation/aggregate-report-detail.js').AggregatedReportDetail} */ (
            await fetchOrGenerateReportForPeriod({
              reportsRepository: createInMemoryReportsRepository(
                undefined,
                laggingStores
              )(),
              packagingRecyclingNotesRepository: createPrnRepo(),
              ...stores,
              ...paramsFor(year, quarter)
            })
          )
        return {
          source,
          suppliers: recyclingActivity.suppliers.map(
            ({ supplierName }) => supplierName
          )
        }
      }

      expect(await generate(2025, 4)).toEqual({
        source: {
          summaryLogId: 'sl-2025',
          lastUploadedAt: '2026-01-05T00:00:00.000Z'
        },
        suppliers: ['December Supplier']
      })
      expect(await generate(2026, 1)).toEqual({
        source: {
          summaryLogId: 'sl-2026',
          lastUploadedAt: '2026-02-05T00:00:00.000Z'
        },
        suppliers: ['January Supplier']
      })
    })

    it('derives rows and source from the same submission when a new submission commits mid-read', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const packagingRecyclingNotesRepository = createPrnRepo()
      const params = defaultParams()
      const ledgerId = reportLedger(params)
      const first = {
        fileId: 'sl-1',
        submittedAt: SUBMITTED_AT,
        entries: [buildReceivedEntry({ SUPPLIER_NAME: 'First Supplier' })]
      }
      const second = {
        fileId: 'sl-2',
        submittedAt: '2024-02-15T00:00:00.000Z',
        entries: [buildReceivedEntry({ SUPPLIER_NAME: 'Second Supplier' })]
      }

      const beforeCommit = emptySummaryLogStores()
      await submitSummaryLog(beforeCommit, ledgerId, first)
      const afterCommit = emptySummaryLogStores()
      await submitSummaryLog(afterCommit, ledgerId, first)
      await submitSummaryLog(afterCommit, ledgerId, second)

      let lookups = 0
      /** @type {SummaryLogsRepository} */
      const summaryLogsRepository = {
        ...afterCommit.summaryLogsRepository,
        findLatestSubmitted: (key) =>
          (lookups++ === 0
            ? beforeCommit
            : afterCommit
          ).summaryLogsRepository.findLatestSubmitted(key)
      }
      const { summaryLogRowStatesRepository } = afterCommit

      const report =
        /** @type {import('#reports/domain/aggregation/aggregate-report-detail.js').AggregatedReportDetail} */ (
          await fetchOrGenerateReportForPeriod({
            reportsRepository,
            summaryLogsRepository,
            summaryLogRowStatesRepository,
            packagingRecyclingNotesRepository,
            ...params
          })
        )

      expect(report.source).toEqual({
        summaryLogId: 'sl-1',
        lastUploadedAt: SUBMITTED_AT
      })
      expect(
        report.recyclingActivity.suppliers.map(
          ({ supplierName }) => supplierName
        )
      ).toEqual(['First Supplier'])
    })

    it('throws 404 period_not_required when no report is stored and the period is not owed', async () => {
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [])

      await laggingStores.settled()
      await expect(
        fetchOrGenerateReportForPeriod({
          reportsRepository: createInMemoryReportsRepository(
            undefined,
            laggingStores
          )(),
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository: createPrnRepo(),
          ...params,
          requiredPeriods: []
        })
      ).rejects.toMatchObject({
        isBoom: true,
        output: { statusCode: 404 },
        code: 'period_not_required'
      })
    })

    it('returns stored report when one exists, owed or not', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const packagingRecyclingNotesRepository = createPrnRepo()
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [])
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      await reportsRepository.createReport({
        ...params.key,
        accreditationNumber: ACCREDITATION_NUMBER,
        year: toYear(2024),
        cadence: 'monthly',
        period: 1,
        submissionNumber: 1,
        startDate: calendarDate('2024-01-01'),
        endDate: calendarDate('2024-01-31'),
        dueDate: calendarDate('2024-02-15'),
        changedBy,
        material: 'plastic',
        wasteProcessingType: 'reprocessor',
        source: {
          summaryLogId: toSummaryLogFileId('sl-1'),
          lastUploadedAt: '2026-04-01T21:22:28.351Z'
        },
        prn: null,
        recyclingActivity: {
          suppliers: [],
          totalTonnageReceived: 0,
          tonnageRecycled: null,
          tonnageNotRecycled: null
        },
        wasteSent: {
          tonnageSentToReprocessor: 0,
          tonnageSentToExporter: 0,
          tonnageSentToAnotherSite: 0,
          finalDestinations: []
        }
      })

      await laggingStores.settled()
      const report = await fetchOrGenerateReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params,
        requiredPeriods: []
      })

      const storedReport =
        /** @type {import('#reports/repository/port.js').Report} */ (report)
      expect(storedReport.id).toBeDefined()
      expect(storedReport.status.currentStatus).toBe(REPORT_STATUS.IN_PROGRESS)
    })

    it('returns stored report when submissionNumber matches a previous submission', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const packagingRecyclingNotesRepository = createPrnRepo()
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [])
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      const baseReport = {
        ...params.key,
        accreditationNumber: ACCREDITATION_NUMBER,
        year: toYear(2024),
        cadence: CADENCE.monthly,
        period: 1,
        startDate: calendarDate('2024-01-01'),
        endDate: calendarDate('2024-01-31'),
        dueDate: calendarDate('2024-02-15'),
        changedBy,
        material: 'plastic',
        wasteProcessingType: 'reprocessor',
        source: {
          summaryLogId: toSummaryLogFileId('sl-1'),
          lastUploadedAt: null
        },
        prn: null,
        recyclingActivity: {
          suppliers: [],
          totalTonnageReceived: 0,
          tonnageRecycled: null,
          tonnageNotRecycled: null
        },
        wasteSent: {
          tonnageSentToReprocessor: 0,
          tonnageSentToExporter: 0,
          tonnageSentToAnotherSite: 0,
          finalDestinations: []
        }
      }

      const report1 = await reportsRepository.createReport({
        ...baseReport,
        submissionNumber: 1
      })
      await reportsRepository.updateReportStatus({
        reportId: report1.id,
        version: 1,
        status: 'submitted',
        slot: REPORT_STATUS_SLOT.SUBMITTED,
        changedBy,
        submissionDeclaredBy: 'Test User'
      })
      await reportsRepository.createReport({
        ...baseReport,
        submissionNumber: 2
      })

      await laggingStores.settled()
      const report = await fetchOrGenerateReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params,
        submissionNumber: 1
      })

      const storedReport =
        /** @type {import('#reports/repository/port.js').Report} */ (report)
      expect(storedReport.id).toBe(report1.id)
    })

    it('returns computed report with aggregated waste data', async () => {
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [buildReceivedEntry()])
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const packagingRecyclingNotesRepository = createPrnRepo()

      await laggingStores.settled()
      const report = await fetchOrGenerateReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params
      })

      expect(report.recyclingActivity?.suppliers).toHaveLength(1)
      expect(report.recyclingActivity?.suppliers[0]?.supplierName).toBe(
        'Supplier A'
      )
    })

    describe('rows from other periods', () => {
      const generateJanuary = async (entries) => {
        const params = defaultParams()
        const stores = await seedState(params, entries)
        return /** @type {import('#reports/domain/aggregation/aggregate-report-detail.js').AggregatedReportDetail} */ (
          await fetchOrGenerateReportForPeriod({
            reportsRepository: createInMemoryReportsRepository(
              undefined,
              laggingStores
            )(),
            packagingRecyclingNotesRepository: createPrnRepo(),
            ...stores,
            ...params
          })
        )
      }

      /** @param {string} rowId @param {string} dateLeftSite */
      const sentOnEntry = (rowId, dateLeftSite) =>
        buildSummaryLogRowStateEntry({
          rowId,
          wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
          data: {
            FINAL_DESTINATION_NAME: 'Dest A',
            FINAL_DESTINATION_FACILITY_TYPE: 'Reprocessor',
            TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON: 50,
            DATE_LOAD_LEFT_SITE: dateLeftSite
          }
        })

      it('leaves out rows dated outside the period', async () => {
        const report = await generateJanuary([
          buildReceivedEntry({ SUPPLIER_NAME: 'January' }),
          {
            ...buildReceivedEntry({
              SUPPLIER_NAME: 'February',
              DATE_RECEIVED_FOR_REPROCESSING: '2024-02-03'
            }),
            rowId: 'row-2'
          },
          sentOnEntry('sent-jan', '2024-01-31T09:00:00.000Z'),
          sentOnEntry('sent-feb', '2024-02-01')
        ])

        expect(
          report.recyclingActivity.suppliers.map(
            ({ supplierName }) => supplierName
          )
        ).toEqual(['January'])
        expect(report.wasteSent.tonnageSentToReprocessor).toBe(50)
      })

      it('counts a sent-on load by the date it left site', async () => {
        const report = await generateJanuary([
          buildReceivedEntry({ DATE_RECEIVED_FOR_REPROCESSING: '2023-12-20' }),
          sentOnEntry('sent-jan', '2024-01-05')
        ])

        expect(report.recyclingActivity.suppliers).toEqual([])
        expect(report.wasteSent.tonnageSentToReprocessor).toBe(50)
      })

      it('still counts received rows with no received date as excluded', async () => {
        const report = await generateJanuary([
          buildReceivedEntry({ DATE_RECEIVED_FOR_REPROCESSING: null })
        ])

        expect(report.diagnostics.wasteReceivedRecordsExcluded).toBe(1)
      })

      it('counts a refused load by the date it was repatriated', async () => {
        const registration = buildReadExporterRegistration({
          accreditations: accreditationsByYear(
            buildReadExporterAccreditation(readModelAccreditation())
          )
        })
        /** @param {number} period */
        const exporterParams = (period) => ({
          ...defaultParams(),
          reportRegistration: {
            registration,
            accreditation: registration.accreditations[toYear(2024)]
          },
          period
        })
        const stores = await seedState(exporterParams(1), [
          buildSummaryLogRowStateEntry({
            rowId: 'refused-load',
            wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
            data: {
              DATE_RECEIVED_FOR_EXPORT: '2024-01-05',
              DATE_OF_EXPORT: '2024-01-10',
              DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED: '2024-02-14',
              TONNAGE_RECEIVED_FOR_EXPORT: 12.5,
              TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 11.75,
              WAS_THE_WASTE_REFUSED: 'Yes'
            }
          })
        ])
        /** @param {number} period */
        const exportActivityFor = async (period) => {
          const report =
            /** @type {import('#reports/domain/aggregation/aggregate-report-detail.js').AggregatedReportDetail} */ (
              await fetchOrGenerateReportForPeriod({
                reportsRepository: createInMemoryReportsRepository(
                  undefined,
                  laggingStores
                )(),
                packagingRecyclingNotesRepository: createPrnRepo(),
                ...stores,
                ...exporterParams(period)
              })
            )
          return report.exportActivity
        }

        const january = await exportActivityFor(1)
        expect(january?.totalTonnageExported).toBe(11.75)
        expect(january?.tonnageRepatriated).toBe(0)

        const february = await exportActivityFor(2)
        expect(february?.totalTonnageExported).toBe(0)
        expect(february?.tonnageRepatriated).toBe(11.75)
      })
    })

    describe('incompleteSummaryLogRows (PAE-1420)', () => {
      // A received row whose positive tonnage triggers the supplier rule but
      // carries none of the six mandatory supplier fields: six missing fields.
      const incompleteReceivedEntry = () =>
        buildSummaryLogRowStateEntry({
          rowId: 'row-1',
          wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
          data: { TONNAGE_RECEIVED_FOR_RECYCLING: 5 }
        })

      const completeReceivedEntry = () =>
        buildSummaryLogRowStateEntry({
          rowId: 'row-1',
          wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
          data: {
            TONNAGE_RECEIVED_FOR_RECYCLING: 5,
            SUPPLIER_NAME: 'Acme Waste Ltd',
            SUPPLIER_ADDRESS: '1 Depot Road',
            SUPPLIER_POSTCODE: 'AB1 2CD',
            SUPPLIER_EMAIL: 'ops@acme.example',
            SUPPLIER_PHONE_NUMBER: '01234 567890',
            ACTIVITIES_CARRIED_OUT_BY_SUPPLIER: 'Baling'
          }
        })

      const generate = async (entries, reportDataValidationEnabled) => {
        const params = {
          ...defaultParams(),
          year: toYear(2026),
          requiredPeriods: generateAllPeriodsForYear('monthly', toYear(2026))
        }
        const { summaryLogsRepository, summaryLogRowStatesRepository } =
          await seedState(params, entries)
        return fetchOrGenerateReportForPeriod({
          reportsRepository: createInMemoryReportsRepository(
            undefined,
            laggingStores
          )(),
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository: createPrnRepo(),
          ...params,
          reportDataValidationEnabled
        })
      }

      it('attaches incompleteSummaryLogRows on the generate branch when the flag is on and data is incomplete', async () => {
        const report = await generate([incompleteReceivedEntry()], true)

        const { incompleteSummaryLogRows } = report
        expect(incompleteSummaryLogRows?.total).toBe(6)
        expect(incompleteSummaryLogRows?.issues).toHaveLength(6)
        expect(incompleteSummaryLogRows?.issues).toContainEqual(
          expect.objectContaining({ rowId: 'row-1', field: 'SUPPLIER_NAME' })
        )
      })

      it('caps issues at MAX_ISSUES_REPORTED while total stays truthful', async () => {
        // Each incomplete received row contributes six missing supplier fields,
        // so enough rows breach the display cap. total stays truthful; issues
        // is capped.
        const FIELDS_PER_ROW = 6
        const rowCount = Math.ceil((MAX_ISSUES_REPORTED + 1) / FIELDS_PER_ROW)
        const entries = Array.from({ length: rowCount }, (_, index) =>
          buildSummaryLogRowStateEntry({
            rowId: `row-${index + 1}`,
            wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
            data: { TONNAGE_RECEIVED_FOR_RECYCLING: 5 }
          })
        )

        const report = await generate(entries, true)

        const { incompleteSummaryLogRows } = report
        expect(incompleteSummaryLogRows?.total).toBe(rowCount * FIELDS_PER_ROW)
        expect(incompleteSummaryLogRows?.total).toBeGreaterThan(
          MAX_ISSUES_REPORTED
        )
        expect(incompleteSummaryLogRows?.issues).toHaveLength(
          MAX_ISSUES_REPORTED
        )
      })

      it('omits incompleteSummaryLogRows when the flag is off despite incomplete data', async () => {
        const report = await generate([incompleteReceivedEntry()], false)

        expect(report).not.toHaveProperty('incompleteSummaryLogRows')
      })

      it('omits incompleteSummaryLogRows when the flag is on but data is complete', async () => {
        const report = await generate([completeReceivedEntry()], true)

        expect(report).not.toHaveProperty('incompleteSummaryLogRows')
      })

      it('reports incomplete rows from other periods when the flag is on', async () => {
        const marchRow = buildSummaryLogRowStateEntry({
          rowId: 'row-march',
          wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
          data: {
            TONNAGE_RECEIVED_FOR_RECYCLING: 5,
            DATE_RECEIVED_FOR_REPROCESSING: '2026-03-05'
          }
        })

        const report = await generate([marchRow], true)

        expect(report.incompleteSummaryLogRows?.issues).toContainEqual(
          expect.objectContaining({ rowId: 'row-march' })
        )
      })

      it('never attaches incompleteSummaryLogRows on the stored-report branch', async () => {
        const params = defaultParams()
        const { summaryLogsRepository, summaryLogRowStatesRepository } =
          await seedState(params, [incompleteReceivedEntry()])
        const reportsRepository = createInMemoryReportsRepository(
          undefined,
          laggingStores
        )()
        const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

        await reportsRepository.createReport({
          ...params.key,
          accreditationNumber: ACCREDITATION_NUMBER,
          year: toYear(2024),
          cadence: 'monthly',
          period: 1,
          submissionNumber: 1,
          startDate: calendarDate('2024-01-01'),
          endDate: calendarDate('2024-01-31'),
          dueDate: calendarDate('2024-02-15'),
          changedBy,
          material: 'plastic',
          wasteProcessingType: 'reprocessor',
          source: {
            summaryLogId: toSummaryLogFileId('sl-1'),
            lastUploadedAt: null
          },
          prn: null,
          recyclingActivity: {
            suppliers: [],
            totalTonnageReceived: 0,
            tonnageRecycled: null,
            tonnageNotRecycled: null
          },
          wasteSent: {
            tonnageSentToReprocessor: 0,
            tonnageSentToExporter: 0,
            tonnageSentToAnotherSite: 0,
            finalDestinations: []
          }
        })

        await laggingStores.settled()
        const report = await fetchOrGenerateReportForPeriod({
          reportsRepository,
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository: createPrnRepo(),
          ...params,
          reportDataValidationEnabled: true
        })

        expect(report).not.toHaveProperty('incompleteSummaryLogRows')
      })
    })
  })

  describe('fetchReportBySubmissionNumber', () => {
    const baseReportFields = (params, changedBy) => ({
      ...params.key,
      accreditationNumber: ACCREDITATION_NUMBER,
      year: toYear(2024),
      cadence: CADENCE.monthly,
      period: 1,
      startDate: calendarDate('2024-01-01'),
      endDate: calendarDate('2024-01-31'),
      dueDate: calendarDate('2024-02-15'),
      changedBy,
      material: 'plastic',
      wasteProcessingType: 'reprocessor',
      source: {
        summaryLogId: toSummaryLogFileId('sl-1'),
        lastUploadedAt: null
      },
      prn: null,
      recyclingActivity: {
        suppliers: [],
        totalTonnageReceived: 0,
        tonnageRecycled: null,
        tonnageNotRecycled: null
      },
      wasteSent: {
        tonnageSentToReprocessor: 0,
        tonnageSentToExporter: 0,
        tonnageSentToAnotherSite: 0,
        finalDestinations: []
      }
    })

    it('returns null when submissionNumber does not match current or any previous submission', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const params = defaultParams()
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      await reportsRepository.createReport({
        ...baseReportFields(params, changedBy),
        submissionNumber: 1
      })

      const result = await fetchReportBySubmissionNumber(
        reportsRepository,
        params.key,
        toYear(2024),
        'monthly',
        1,
        99
      )

      expect(result).toBeNull()
    })
  })

  describe('createReportForPeriod', () => {
    it('creates a report and returns the full object', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [buildReceivedEntry()])
      const packagingRecyclingNotesRepository = createPrnRepo()
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      const report = await createReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params,
        changedBy
      })

      expect(report.id).toBeDefined()
      expect(report.status.currentStatus).toBe(REPORT_STATUS.IN_PROGRESS)
      expect(report.material).toBe('plastic')
      expect(report.recyclingActivity).toBeDefined()
      expect(report.wasteSent).toBeDefined()
    })

    it('stores waste from every month of the quarter', async () => {
      const params = {
        ...defaultParams(),
        reportRegistration: {
          registration: readModelRegistration({ accreditations: {} }),
          accreditation: null
        },
        cadenceAccreditation: {
          cadence: CADENCE.quarterly,
          accreditationNumber: null
        },
        requiredPeriods: generateAllPeriodsForYear('quarterly', toYear(2024))
      }
      // Neither row carries a January date, so a read of January alone finds nothing.
      const stores = await seedState(params, [
        buildSummaryLogRowStateEntry({
          rowId: 'received-in-february',
          wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
          data: {
            MONTH_RECEIVED_FOR_REPROCESSING: '2024-02',
            TONNAGE_RECEIVED_FOR_RECYCLING: 38.04,
            SUPPLIER_NAME: 'SUEZ recycling',
            ACTIVITIES_CARRIED_OUT_BY_SUPPLIER: 'Sorter'
          }
        }),
        buildSummaryLogRowStateEntry({
          rowId: 'sent-on-in-march',
          wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
          data: {
            DATE_LOAD_LEFT_SITE: '2024-03-20',
            TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON: 12,
            FINAL_DESTINATION_NAME: 'Dest A',
            FINAL_DESTINATION_FACILITY_TYPE: 'Reprocessor'
          }
        })
      ])

      const report = await createReportForPeriod({
        reportsRepository: createInMemoryReportsRepository(
          undefined,
          laggingStores
        )(),
        packagingRecyclingNotesRepository: createPrnRepo(),
        ...stores,
        ...params,
        changedBy: { id: 'user-1', name: 'Alice', position: 'Officer' }
      })

      expect(report).toMatchObject({
        recyclingActivity: { totalTonnageReceived: 38.04 },
        wasteSent: { tonnageSentToReprocessor: 12 }
      })
    })

    it('refuses creation over an incomplete row from another period when the flag is on', async () => {
      const params = {
        ...defaultParams(),
        year: toYear(2026),
        requiredPeriods: generateAllPeriodsForYear('monthly', toYear(2026))
      }
      const stores = await seedState(params, [
        buildSummaryLogRowStateEntry({
          rowId: 'row-march',
          wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
          data: {
            TONNAGE_RECEIVED_FOR_RECYCLING: 5,
            DATE_RECEIVED_FOR_REPROCESSING: '2026-03-05'
          }
        })
      ])

      await expect(
        createReportForPeriod({
          reportsRepository: createInMemoryReportsRepository(
            undefined,
            laggingStores
          )(),
          packagingRecyclingNotesRepository: createPrnRepo(),
          ...stores,
          ...params,
          changedBy: { id: 'user-1', name: 'Alice', position: 'Officer' },
          reportDataValidationEnabled: true
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })

    it('throws conflict when report already exists for period', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [buildReceivedEntry()])
      const packagingRecyclingNotesRepository = createPrnRepo()
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      await createReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params,
        changedBy
      })

      await expect(
        createReportForPeriod({
          reportsRepository,
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository,
          ...params,
          changedBy
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 409 } })
    })

    it('throws 404 period_not_required for a period not owed, storing nothing', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [buildReceivedEntry()])

      await expect(
        createReportForPeriod({
          reportsRepository,
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository: createPrnRepo(),
          ...params,
          requiredPeriods: [],
          changedBy: { id: 'user-1', name: 'Alice', position: 'Officer' }
        })
      ).rejects.toMatchObject({
        isBoom: true,
        output: { statusCode: 404 },
        code: 'period_not_required'
      })
      expect(await reportsRepository.findAllPeriodicReports()).toStrictEqual([])
    })

    it('throws badRequest for period that has not yet ended', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const packagingRecyclingNotesRepository = createPrnRepo()
      const params = defaultParams()
      params.year = toYear(2099)
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [])
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      await expect(
        createReportForPeriod({
          reportsRepository,
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository,
          ...params,
          changedBy
        })
      ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    })

    it('records the material the registration is read as, a glass recycling process for glass', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const params = defaultParams()
      params.reportRegistration = {
        ...params.reportRegistration,
        registration: readModelRegistration({ material: 'glass_re_melt' })
      }
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [buildReceivedEntry()])
      const packagingRecyclingNotesRepository = createPrnRepo()
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      const report = await createReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params,
        changedBy
      })

      expect(report.material).toBe('glass_re_melt')
    })

    it('formats site address into single-line string', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const params = defaultParams()
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [buildReceivedEntry()])
      const packagingRecyclingNotesRepository = createPrnRepo()
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      const report = await createReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params,
        changedBy
      })

      expect(report.siteAddress).toBe('1 Recycling Lane, Greenville, GR1 1AA')
    })

    it('records the site address as submitted when its town could not be found', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const params = defaultParams()
      params.reportRegistration = {
        ...params.reportRegistration,
        registration: readModelRegistration({
          site: { address: { fullAddress: '1 Recycling Lane GR1 1AA' } }
        })
      }
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [buildReceivedEntry()])
      const packagingRecyclingNotesRepository = createPrnRepo()
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      const report = await createReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params,
        changedBy
      })

      expect(report.siteAddress).toBe('1 Recycling Lane GR1 1AA')
    })

    it('records the site address as submitted when its parts have no town', async () => {
      const reportsRepository = createInMemoryReportsRepository(
        undefined,
        laggingStores
      )()
      const params = defaultParams()
      params.reportRegistration = {
        ...params.reportRegistration,
        registration: readModelRegistration({
          site: {
            address: {
              line1: '1 Recycling Lane',
              postcode: 'GR1 1AA',
              fullAddress:
                '1 Recycling Lane, Unit 4, Greenville, Shire, GR1 1AA'
            }
          }
        })
      }
      const { summaryLogsRepository, summaryLogRowStatesRepository } =
        await seedState(params, [buildReceivedEntry()])
      const packagingRecyclingNotesRepository = createPrnRepo()
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      const report = await createReportForPeriod({
        reportsRepository,
        summaryLogsRepository,
        summaryLogRowStatesRepository,
        packagingRecyclingNotesRepository,
        ...params,
        changedBy
      })

      expect(report.siteAddress).toBe(
        '1 Recycling Lane, Unit 4, Greenville, Shire, GR1 1AA'
      )
    })

    describe('prn', () => {
      const IN_PERIOD = new Date('2024-01-15T12:00:00.000Z')
      const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

      /** @param {ReturnType<typeof defaultParams>} params */
      const accreditationOf = ({ numbers, cadenceAccreditation }) => ({
        ...LEDGER_IDS,
        ...numbers,
        accreditationNumber: cadenceAccreditation.accreditationNumber
      })

      const buildIssuedPrn = (accreditation, tonnage) =>
        buildAwaitingAcceptancePrn({
          ...underAccreditation(accreditation),
          tonnage,
          status: {
            currentStatus: PRN_STATUS.AWAITING_ACCEPTANCE,
            currentStatusAt: IN_PERIOD,
            issued: { at: IN_PERIOD, by: { id: 'test', name: 'test' } },
            history: [
              {
                status: PRN_STATUS.AWAITING_ACCEPTANCE,
                at: IN_PERIOD,
                by: { id: 'test', name: 'test' }
              }
            ]
          }
        })

      it('is null for non-accredited operator', async () => {
        const reportsRepository = createInMemoryReportsRepository(
          undefined,
          laggingStores
        )()
        const params = {
          ...defaultParams(),
          reportRegistration: {
            registration: readModelRegistration({ accreditations: {} }),
            accreditation: null
          },
          cadenceAccreditation: {
            cadence: CADENCE.quarterly,
            accreditationNumber: null
          },
          requiredPeriods: generateAllPeriodsForYear('quarterly', toYear(2024))
        }
        const { summaryLogsRepository, summaryLogRowStatesRepository } =
          await seedState(params, [buildReceivedEntry()])
        const prnRepo = createPrnRepo()

        const report = await createReportForPeriod({
          reportsRepository,
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository: prnRepo,
          ...params,
          changedBy
        })

        expect(report.prn).toBeNull()
      })

      it('persists prn with issuedTonnage 0 when accredited and no PRNs exist', async () => {
        const reportsRepository = createInMemoryReportsRepository(
          undefined,
          laggingStores
        )()
        const params = defaultParams()
        const { summaryLogsRepository, summaryLogRowStatesRepository } =
          await seedState(params, [buildReceivedEntry()])
        const prnRepo = createPrnRepo()

        const report = await createReportForPeriod({
          reportsRepository,
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository: prnRepo,
          ...params,
          changedBy
        })

        expect(report.prn?.issuedTonnage).toBe(0)
      })

      it('persists prn with summed issuedTonnage from PRNs in period', async () => {
        const reportsRepository = createInMemoryReportsRepository(
          undefined,
          laggingStores
        )()
        const params = defaultParams()
        const { summaryLogsRepository, summaryLogRowStatesRepository } =
          await seedState(params, [buildReceivedEntry()])
        const prnRepo = await seedPrnRepo(
          buildIssuedPrn(accreditationOf(params), 30),
          buildIssuedPrn(accreditationOf(params), 20)
        )

        const report = await createReportForPeriod({
          reportsRepository,
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository: prnRepo,
          ...params,
          changedBy
        })

        expect(report.prn?.issuedTonnage).toBe(50)
      })

      it("counts the PRNs of the report's accreditation, not the registration's current one", async () => {
        const reportsRepository = createInMemoryReportsRepository(
          undefined,
          laggingStores
        )()
        const currentAccreditationNumber =
          toAccreditationNumber('A25ER5000000002PL')
        const reportAccreditation = readModelAccreditation()
        const params = {
          ...defaultParams(),
          reportRegistration: {
            registration: readModelRegistration({
              accreditations: accreditationsByYear(
                reportAccreditation,
                readModelAccreditation(currentAccreditationNumber, toYear(2025))
              )
            }),
            accreditation: reportAccreditation
          }
        }
        const { summaryLogsRepository, summaryLogRowStatesRepository } =
          await seedState(params, [buildReceivedEntry()])
        const prnRepo = await seedPrnRepo(
          buildIssuedPrn(accreditationOf(params), 30),
          buildIssuedPrn(
            {
              ...accreditationOf(params),
              accreditationNumber: currentAccreditationNumber
            },
            40
          )
        )

        const report = await createReportForPeriod({
          reportsRepository,
          summaryLogsRepository,
          summaryLogRowStatesRepository,
          packagingRecyclingNotesRepository: prnRepo,
          ...params,
          changedBy
        })

        expect(report.prn?.issuedTonnage).toBe(30)
      })
    })
  })
})

describe('createReportsService', () => {
  it('delegates hasReportSubmittedSince to the repository and returns its result', async () => {
    const reportsRepository = /** @type {any} */ ({
      hasReportSubmittedSince: vi.fn().mockResolvedValue(true),
      findPeriodicReport: vi.fn()
    })
    const service = createReportsService(reportsRepository)

    /** @type {import('#reports/repository/port.js').HasReportSubmittedSinceParams} */
    const params = {
      organisationNumber: toOrganisationNumber('500123'),
      registrationNumber: toRegistrationNumber('R25SR500010912PL'),
      year: toYear(2026),
      since: '2026-07-01T00:00:00.000Z'
    }
    const result = await service.hasReportSubmittedSince(params)

    expect(reportsRepository.hasReportSubmittedSince).toHaveBeenCalledWith(
      params
    )
    expect(result).toBe(true)
  })

  it('delegates findPeriodicReport to the repository and returns its result', async () => {
    const periodicReport = {
      organisationNumber: '500123',
      registrationNumber: 'R25SR500010912PL'
    }
    const reportsRepository = /** @type {any} */ ({
      hasReportSubmittedSince: vi.fn(),
      findPeriodicReport: vi.fn().mockResolvedValue(periodicReport)
    })
    const service = createReportsService(reportsRepository)

    const params = {
      organisationNumber: toOrganisationNumber('500123'),
      registrationNumber: toRegistrationNumber('R25SR500010912PL'),
      year: toYear(2024)
    }
    const result = await service.findPeriodicReport(params)

    expect(reportsRepository.findPeriodicReport).toHaveBeenCalledWith(params)
    expect(result).toBe(periodicReport)
  })
})

describe('withResubmissionEligibility', () => {
  const changedBy = { id: 'user-1', name: 'Alice', position: 'Officer' }

  it('offers resubmission of a report submitted before any read has caught up with its creation', async () => {
    const reportsRepository = createInMemoryReportsRepository(
      undefined,
      laggingStores
    )()
    const { id: reportId } = await reportsRepository.createReport(
      buildCreateReportParams()
    )
    await reportsRepository.updateReportStatus({
      reportId,
      version: 1,
      status: REPORT_STATUS.READY_TO_SUBMIT,
      slot: REPORT_STATUS_SLOT.READY,
      changedBy
    })
    const submitted = await reportsRepository.updateReportStatus({
      reportId,
      version: 2,
      status: REPORT_STATUS.SUBMITTED,
      slot: REPORT_STATUS_SLOT.SUBMITTED,
      changedBy,
      submissionDeclaredBy: 'Test User'
    })

    const result = await withResubmissionEligibility(
      reportsRepository,
      submitted
    )

    expect(result.canRequestResubmission).toBe(true)
  })
})

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
