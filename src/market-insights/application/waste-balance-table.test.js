import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { toYear } from '#common/helpers/dates/year.js'
import { describe, it, expect, vi } from 'vitest'
import {
  ACCREDITATION_STATUS,
  GLASS_RECYCLING_PROCESS,
  MATERIAL,
  REGULATOR,
  REPROCESSING_TYPE,
  TONNAGE_MONITORING_MATERIALS,
  WASTE_PROCESSING_TYPE
} from '#domain/organisations/model.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { WASTE_RECORD_TYPE } from '#waste-records/index.js'
import { WASTE_BALANCE_OUTCOME } from '#waste-balances/domain/waste-balance-classification.js'
import {
  buildLedgerEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import {
  createInMemorySummaryLogRowStatesRepository,
  seedSummaryLogRowStates
} from '#waste-records/test-support.js'
import {
  createInMemoryOrganisationReadRepository,
  accreditationsByYear,
  buildReadAccreditation,
  buildReadExporterAccreditation,
  buildReadExporterRegistration,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  withStandingThrough
} from '#organisation-read-model/test-support.js'
import { resolveMaterial } from '#domain/organisations/registration-utils.js'
import { calendarDate } from '#common/helpers/date-formatter.js'
import {
  createInMemoryReportsRepository,
  buildSubmittedReport,
  buildUnsubmittedReport
} from '#reports/test-support.js'
import {
  EXPORTER_AND_REPROCESSOR,
  MERGED_ROWS,
  SEPARATE_ROWS
} from '#market-insights/domain/waste-balance-figures.js'
import { partialMock } from '#test/type-helpers.js'
import { recordOf } from '#common/helpers/record-of.js'
import { toYearMonth, yearOf } from '#common/helpers/dates/year-month.js'
import {
  aggregateWasteBalanceTable,
  mergeRowsFromFewOperators
} from './waste-balance-table.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { YearMonth } from '#common/helpers/dates/year-month.js' */
/** @import { StatusHistoryEntry } from '#domain/organisations/accreditation.js' */
/** @import { AppliedForMaterial, GlassRecyclingProcess, RegulatorValue, ReprocessingType, StoredAccreditationStatus, WasteProcessingTypeValue } from '#domain/organisations/model.js' */
/** @import { AccreditationNumber } from '#domain/organisations/numbers.js' */
/** @import { OperatorCounts } from '#market-insights/application/operator-counts.js' */
/** @import { PublishedWasteBalanceFigures } from '#market-insights/domain/waste-balance-figures.js' */
/** @import { Organisation as ServedOrganisation, Registration, Status } from '#organisation-read-model/index.js' */
/** @import { OverseasSite } from '#overseas-sites/index.js' */
/** @import { CreateReportParams, ReportsRepository } from '#reports/repository/port.js' */
/** @import { AggregateWasteBalanceTable, EveryRow, WasteBalanceTable } from './waste-balance-table.js' */
/** @import { WasteBalanceRowType } from '#market-insights/domain/waste-balance-figures.js' */

// .vite/setup-files.js configures 999999 as a test organisation.
const TEST_ORG_ID = 999999

const NOW = new Date('2026-07-15T12:00:00.000Z')

const JANUARY_TO_JUNE_2026 = [
  '2026-01',
  '2026-02',
  '2026-03',
  '2026-04',
  '2026-05',
  '2026-06'
].map(toYearMonth)

const ACCREDITED_FROM = '2026-01-01'
const ACCREDITED_TO = '2026-12-31'

const approvedHistory = [
  { status: ACCREDITATION_STATUS.CREATED, updatedAt: '2025-11-01' },
  { status: ACCREDITATION_STATUS.APPROVED, updatedAt: '2025-12-01' }
]

const CONTACT = { fullName: 'Operator Contact', email: 'contact@example.com' }

const SITE_ADDRESS = {
  line1: '1 Mill Lane',
  town: 'Leeds',
  postcode: 'LS1 1AA'
}

/**
 * The read model's view of each stored organisation a test builds, so the
 * read repository is seeded with what the read model serves for it.
 *
 * @type {WeakMap<object, ServedOrganisation>}
 */
const servedFor = new WeakMap()

/**
 * The organisation with `change` applied to each of its registrations.
 *
 * @param {ServedOrganisation} organisation
 * @param {(registration: Registration) => Registration} change
 * @returns {ServedOrganisation}
 */
const changingRegistrations = (organisation, change) => ({
  ...organisation,
  registrations: Object.fromEntries(
    Object.entries(organisation.registrations).map(([number, registration]) => [
      number,
      change(registration)
    ])
  )
})

/**
 * The registration with its standing worked out from its timelines, as the
 * read model serves it while 2026 is open.
 *
 * @param {Registration} registration
 * @returns {Registration}
 */
const withOpenYearStanding = (registration) =>
  withStandingThrough(registration, toYear(2026))

/**
 * Records `served` as the read model's view of `stored`, each registration's
 * standing worked out from its timelines as the read model does while 2026 is
 * open.
 *
 * @template {object} T
 * @param {T} stored
 * @param {ServedOrganisation} served
 * @returns {T}
 */
const serving = (stored, served) => {
  servedFor.set(stored, changingRegistrations(served, withOpenYearStanding))
  return stored
}

/**
 * @param {object} stored
 * @returns {ServedOrganisation}
 */
const servedOf = (stored) => {
  const served = servedFor.get(stored)
  if (!served) {
    throw new Error(
      'No read model organisation was built for this organisation'
    )
  }
  return structuredClone(served)
}

/**
 * A status change as the read model times it.
 *
 * @template {string} S
 * @param {S} status
 * @param {string} day - `YYYY-MM-DD` or an ISO date-time
 */
const changed = (status, day) => ({ status, at: new Date(day).toISOString() })

/** @type {Status<'approved'>} */
const APPROVED_STATUS = {
  current: 'approved',
  lastUpdatedAt: '2025-12-01T00:00:00.000Z',
  timeline: [changed('approved', ACCREDITED_FROM)]
}

/**
 * The served organisation with each registration's accreditations changed by
 * `change`, its standing worked out afresh from the changed timelines.
 *
 * @param {object} stored
 * @param {(registration: any) => object} change
 */
const servedWith = (stored, change) =>
  changingRegistrations(servedOf(stored), (registration) =>
    withOpenYearStanding({ ...registration, ...change(registration) })
  )

/** The served registration with no accreditation, registered only all year. */
const asRegisteredOnly = () => ({ accreditations: {} })

/**
 * The served registration's accreditation in `status`, with `transitions`
 * added to its timeline.
 *
 * @param {string} status
 * @param {Array<{ status: string, updatedAt: string }>} transitions
 */
const accreditationNow = (status, transitions) => (registration) => ({
  accreditations: Object.fromEntries(
    Object.entries(registration.accreditations).map(([year, held]) => [
      year,
      {
        ...held,
        status: {
          current: status,
          timeline: [
            ...held.status.timeline,
            ...transitions.map((t) => changed(t.status, t.updatedAt))
          ]
        }
      }
    ])
  )
})

/**
 * A 24-hex id the reports store accepts, distinct per prefix and operator.
 *
 * @param {string} prefix - one hex character
 * @param {number} orgId
 */
const objectIdFor = (prefix, orgId) => `${prefix}${orgId}`.padStart(24, '0')

/**
 * An accredited operator with one registration, plus the ledger entry naming
 * the summary log it last submitted.
 *
 * @param {{
 *   orgId: number,
 *   material?: AppliedForMaterial,
 *   glassRecyclingProcess?: GlassRecyclingProcess[],
 *   wasteProcessingType?: WasteProcessingTypeValue,
 *   reprocessingType?: ReprocessingType,
 *   overseasSites?: Record<string, { overseasSiteId: string }>,
 *   validFrom?: string,
 *   validTo?: string,
 *   regulator?: RegulatorValue,
 *   siteApproved?: boolean
 * }} options
 */
const makeOperator = ({
  orgId,
  material = MATERIAL.PLASTIC,
  glassRecyclingProcess,
  wasteProcessingType = WASTE_PROCESSING_TYPE.REPROCESSOR,
  reprocessingType = REPROCESSING_TYPE.INPUT,
  overseasSites,
  validFrom = ACCREDITED_FROM,
  validTo = ACCREDITED_TO,
  regulator = REGULATOR.EA,
  siteApproved = true
}) => {
  const id = objectIdFor('a', orgId)
  const registrationId = objectIdFor('b', orgId)
  const accreditationId = `acc-${orgId}`
  const accreditation = buildReadAccreditation({
    accreditationNumber: toAccreditationNumber(`ACC-${orgId}`),
    prnIssuance: { tonnageBand: 'up_to_500' },
    status: {
      current: 'approved',
      lastUpdatedAt: '2025-12-01T00:00:00.000Z',
      timeline: [changed('approved', validFrom)]
    }
  })
  const siteNumbers = Object.keys(overseasSites ?? {})
  const registrationFields = {
    applicationContactDetails: CONTACT,
    approvedPersons: [],
    submitterContactDetails: CONTACT,
    material: resolveMaterial({
      id: registrationId,
      material,
      glassRecyclingProcess
    }),
    status: APPROVED_STATUS,
    submittedToRegulator: { code: regulator }
  }
  const served = buildReadOrganisation({
    organisationNumber: toOrganisationNumber(String(orgId)),
    name: `Operator ${orgId}`,
    status: APPROVED_STATUS,
    submittedToRegulator: { code: regulator },
    submitterContactDetails: CONTACT,
    registrations: {
      [toRegistrationNumber(`REG-${orgId}`)]:
        wasteProcessingType === WASTE_PROCESSING_TYPE.EXPORTER
          ? buildReadExporterRegistration({
              ...registrationFields,
              overseasSites: Object.fromEntries(
                siteNumbers.map((number) => [
                  number,
                  {
                    name: 'Site 1',
                    address: {
                      line1: '1 Dock Road',
                      townOrCity: 'Rotterdam',
                      country: 'Netherlands'
                    }
                  }
                ])
              ),
              accreditations: accreditationsByYear(
                buildReadExporterAccreditation({
                  ...accreditation,
                  overseasSites: Object.fromEntries(
                    siteNumbers.map((number) => [
                      number,
                      {
                        name: 'Site 1',
                        country: 'Netherlands',
                        ...(siteApproved
                          ? {
                              status: /** @type {const} */ ('approved'),
                              approvedOn: calendarDate(ACCREDITED_FROM)
                            }
                          : { status: /** @type {const} */ ('pending') })
                      }
                    ])
                  )
                })
              )
            })
          : buildReadReprocessorRegistration({
              ...registrationFields,
              reprocessingType,
              site: { address: SITE_ADDRESS },
              accreditations: accreditationsByYear(accreditation)
            })
    }
  })

  return {
    organisation: serving(
      {
        id,
        organisationNumber: toOrganisationNumber(String(orgId)),
        companyDetails: { name: `Operator ${orgId}` },
        statusHistory: approvedHistory,
        submittedToRegulator: regulator,
        submitterContactDetails: CONTACT,
        users: [],
        registrations: [
          {
            id: registrationId,
            registrationNumber: `REG-${orgId}`,
            accreditationId,
            statusHistory: approvedHistory,
            validFrom: ACCREDITED_FROM,
            applicationContactDetails: CONTACT,
            approvedPersons: [],
            submitterContactDetails: CONTACT,
            site: { address: SITE_ADDRESS },
            material,
            glassRecyclingProcess,
            wasteProcessingType,
            reprocessingType,
            overseasSites,
            submittedToRegulator: regulator
          }
        ],
        accreditations: [
          {
            id: accreditationId,
            accreditationNumber: `ACC-${orgId}`,
            status: 'approved',
            prnIssuance: { tonnageBand: 'up_to_500' },
            statusHistory: approvedHistory,
            validFrom,
            validTo,
            material,
            wasteProcessingType,
            reprocessingType,
            submittedToRegulator: regulator
          }
        ]
      },
      served
    ),
    ledgerId: {
      organisationId: id,
      registrationId,
      accreditationId,
      organisationNumber: toOrganisationNumber(String(orgId)),
      registrationNumber: toRegistrationNumber(`REG-${orgId}`),
      accreditationNumber: toAccreditationNumber(`ACC-${orgId}`),
      year: toYear(2026)
    },
    summaryLogId: `log-${orgId}`
  }
}

const STAMPED_EXCLUDED = {
  outcome: WASTE_BALANCE_OUTCOME.EXCLUDED,
  reasons: [],
  transactionAmount: 0
}

/**
 * A received load carrying every field the waste-balance classifier reads, so
 * it classifies from its own content. Its stamped classification says the row
 * counts for nothing, so a table reading the stamp instead of re-deriving
 * cannot produce the expected figures.
 */
const receivedRow = (rowId, date, tonnage) => ({
  rowId,
  processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
  wasteRecordType: WASTE_RECORD_TYPE.RECEIVED,
  data: {
    DATE_RECEIVED_FOR_REPROCESSING: date,
    EWC_CODE: '15 01 02',
    DESCRIPTION_WASTE: 'Plastic packaging',
    WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'No',
    GROSS_WEIGHT: tonnage + 1,
    TARE_WEIGHT: 1,
    PALLET_WEIGHT: 0,
    NET_WEIGHT: tonnage,
    BAILING_WIRE_PROTOCOL: 'No',
    HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: 'Sampling',
    WEIGHT_OF_NON_TARGET_MATERIALS: 0,
    RECYCLABLE_PROPORTION_PERCENTAGE: 100,
    TONNAGE_RECEIVED_FOR_RECYCLING: tonnage
  },
  classification: STAMPED_EXCLUDED
})

/**
 * An exported load, likewise complete. The publication buckets it by the date
 * the overseas reprocessor received it.
 */
const exportedRow = (rowId, dateReceivedByOsr, tonnage) => ({
  ...receivedRow(rowId, dateReceivedByOsr, tonnage),
  processingType: PROCESSING_TYPES.EXPORTER,
  wasteRecordType: WASTE_RECORD_TYPE.EXPORTED,
  data: {
    DATE_RECEIVED_FOR_EXPORT: '2026-01-05',
    EWC_CODE: '15 01 02',
    DESCRIPTION_WASTE: 'Plastic packaging',
    WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'No',
    GROSS_WEIGHT: tonnage + 1,
    TARE_WEIGHT: 1,
    PALLET_WEIGHT: 0,
    NET_WEIGHT: tonnage,
    BAILING_WIRE_PROTOCOL: 'No',
    HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: 'Sampling',
    WEIGHT_OF_NON_TARGET_MATERIALS: 0,
    RECYCLABLE_PROPORTION_PERCENTAGE: 100,
    TONNAGE_RECEIVED_FOR_EXPORT: tonnage,
    TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: tonnage,
    DATE_OF_EXPORT: '2026-01-20',
    BASEL_EXPORT_CODE: 'B3010',
    CUSTOMS_CODES: '391510',
    CONTAINER_NUMBER: 'CN-001',
    DATE_RECEIVED_BY_OSR: dateReceivedByOsr,
    OSR_ID: '099',
    DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE: 'No'
  }
})

const approvedOverseasSite = {
  id: 'site-1',
  name: 'Site 1',
  address: { line1: '1 Dock Road', townOrCity: 'Rotterdam' },
  country: 'Netherlands',
  createdAt: new Date('2025-01-01T00:00:00.000Z'),
  updatedAt: new Date('2025-01-01T00:00:00.000Z'),
  validFrom: new Date('2026-01-01T00:00:00.000Z')
}

/**
 * A processed load. The reprocessor-input accreditation reports one but does
 * not credit it — its `processed` table is supplementary.
 */
const processedRow = (rowId, date, tonnage) => ({
  rowId,
  processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
  wasteRecordType: WASTE_RECORD_TYPE.PROCESSED,
  data: {
    DATE_LOAD_LEFT_SITE: date,
    PRODUCT_UK_PACKAGING_WEIGHT_PROPORTION: tonnage
  },
  classification: STAMPED_EXCLUDED
})

const sentOnRow = (rowId, date, tonnage) => ({
  rowId,
  processingType: PROCESSING_TYPES.REPROCESSOR_INPUT,
  wasteRecordType: WASTE_RECORD_TYPE.SENT_ON,
  data: {
    DATE_LOAD_LEFT_SITE: date,
    TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON: tonnage
  },
  classification: STAMPED_EXCLUDED
})

/**
 * The same operator holding only a registration, so it reports quarterly and
 * publishes nothing.
 *
 * @param {ReturnType<typeof makeOperator>} operator
 */
const registeredOnly = ({ organisation }) =>
  serving(
    {
      ...organisation,
      registrations: organisation.registrations.map((registration) => ({
        ...registration,
        accreditationId: null
      })),
      accreditations: []
    },
    servedWith(organisation, asRegisteredOnly)
  )

/**
 * The same operator whose accreditation is held outside re-ex: the stored
 * organisation holds only its registration, and the read model serves the
 * accreditation, approved on `approvedOn`.
 *
 * @param {ReturnType<typeof makeOperator>} operator
 * @param {AccreditationNumber} accreditationNumber
 * @param {string} approvedOn - `YYYY-MM-DD`
 */
const heldOutside = (operator, accreditationNumber, approvedOn) => {
  const stored = registeredOnly(operator)
  return serving(
    stored,
    servedWith(stored, () => ({
      accreditations: {
        2026: {
          accreditationNumber,
          prnIssuance: { tonnageBand: 'up_to_500' },
          status: {
            current: 'approved',
            timeline: [changed('approved', approvedOn)]
          },
          year: toYear(2026)
        }
      }
    }))
  )
}

/**
 * @typedef {Pick<CreateReportParams, 'organisationNumber' | 'registrationNumber' | 'year' | 'cadence' | 'period'>} MonthlyReportRef
 */

/**
 * The organisation with its accreditation moved to the given status, the
 * transitions appended to its history.
 *
 * @template {{ accreditations: { statusHistory: StatusHistoryEntry[] }[] }} Organisation
 * @param {Organisation} organisation
 * @param {StoredAccreditationStatus} status
 * @param {StatusHistoryEntry[]} transitions
 * @param {ServedOrganisation} [served] - what the read model serves after the change, the transitions added to the served timeline unless given
 */
const withAccreditationStatus = (
  organisation,
  status,
  transitions,
  served = servedWith(
    organisation,
    accreditationNow(
      status,
      transitions.map((t) => ({ ...t, updatedAt: String(t.updatedAt) }))
    )
  )
) =>
  serving(
    {
      ...organisation,
      accreditations: organisation.accreditations.map((accreditation) => ({
        ...accreditation,
        status,
        statusHistory: [...accreditation.statusHistory, ...transitions]
      }))
    },
    served
  )

/**
 * The organisation with its accreditation cancelled on the given day. The
 * validity window is kept, as a cancellation leaves it.
 *
 * @template {{ accreditations: { statusHistory: StatusHistoryEntry[] }[] }} Organisation
 * @param {Organisation} organisation
 * @param {string} day - `YYYY-MM-DD`
 */
const cancelledOn = (organisation, day) =>
  withAccreditationStatus(organisation, ACCREDITATION_STATUS.CANCELLED, [
    { status: ACCREDITATION_STATUS.SUSPENDED, updatedAt: day },
    {
      status: ACCREDITATION_STATUS.CANCELLED,
      updatedAt: `${day}T09:00:00.000Z`
    }
  ])

/**
 * The organisation with its cancelled accreditation approved again on the
 * given day.
 *
 * @template {{ accreditations: { statusHistory: StatusHistoryEntry[] }[] }} Organisation
 * @param {Organisation} organisation
 * @param {string} day - `YYYY-MM-DD`
 */
const reinstatedOn = (organisation, day) =>
  withAccreditationStatus(organisation, ACCREDITATION_STATUS.APPROVED, [
    { status: ACCREDITATION_STATUS.APPROVED, updatedAt: day }
  ])

/**
 * The same operator whose accreditation was never granted, so it holds no
 * validity window.
 *
 * @param {ReturnType<typeof makeOperator>} operator
 */
const neverAccredited = ({ organisation }) =>
  serving(
    {
      ...organisation,
      accreditations: organisation.accreditations.map(
        ({ validFrom: _validFrom, validTo: _validTo, ...accreditation }) => ({
          ...accreditation,
          status: ACCREDITATION_STATUS.CREATED,
          statusHistory: [approvedHistory[0]]
        })
      )
    },
    servedWith(organisation, asRegisteredOnly)
  )

/**
 * The same operator whose approval was reverted, which leaves the validity
 * window on the record.
 *
 * @param {ReturnType<typeof makeOperator>} operator
 */
const approvalReverted = ({ organisation }) =>
  serving(
    {
      ...organisation,
      accreditations: organisation.accreditations.map((accreditation) => ({
        ...accreditation,
        status: ACCREDITATION_STATUS.CREATED,
        statusHistory: [
          ...accreditation.statusHistory,
          { status: ACCREDITATION_STATUS.CREATED, updatedAt: '2026-02-01' }
        ]
      }))
    },
    servedWith(organisation, asRegisteredOnly)
  )

/**
 * The monthly report an operator submitted for one period of 2026.
 *
 * @param {ReturnType<typeof makeOperator>} operator
 * @param {number} period
 * @returns {MonthlyReportRef}
 */
const monthlyReport = ({ organisation }, period) => ({
  organisationNumber: organisation.organisationNumber,
  registrationNumber: toRegistrationNumber(
    organisation.registrations[0].registrationNumber
  ),
  year: toYear(2026),
  cadence: 'monthly',
  period
})

/**
 * Run the aggregation over in-memory adapters seeded with the given
 * submissions. Each submission names the ledger partition that wrote it, so a
 * test can put two partitions behind one summary log.
 *
 * @param {{
 *   organisations: any[],
 *   submissions: any[],
 *   reports?: MonthlyReportRef[],
 *   unsubmittedReports?: MonthlyReportRef[],
 *   readModelOrganisations?: any[],
 *   months?: YearMonth[],
 *   now?: Date
 * }} options
 */
const run = async ({
  organisations,
  submissions,
  reports = [],
  unsubmittedReports = [],
  readModelOrganisations = organisations,
  months = JANUARY_TO_JUNE_2026,
  now = NOW
}) => {
  const laggingStores = createLaggingStores()
  const seededReports = createInMemoryReportsRepository(
    undefined,
    laggingStores
  )()
  for (const report of reports) {
    await buildSubmittedReport(seededReports, laggingStores, report)
  }
  for (const report of unsubmittedReports) {
    await buildUnsubmittedReport(seededReports, laggingStores, report)
  }
  /** @type {ReportsRepository} */
  const reportsRepository = {
    ...seededReports,
    findAllPeriodicReports: async () => {
      throw new Error('waste balance table read every periodic report')
    }
  }

  const summaryLogRowStatesRepository =
    createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()

  for (const { ledgerId, summaryLogId, rows } of submissions) {
    await seedSummaryLogRowStates(
      summaryLogRowStatesRepository,
      laggingStores,
      ledgerId,
      rows,
      summaryLogId
    )
  }

  const ledgerRepository = createInMemoryLedgerRepository(
    submissions.map(({ ledgerId, summaryLogId }, index) =>
      partialMock(
        buildLedgerEvent({
          ...ledgerId,
          number: index + 1,
          payload: { summaryLogId, creditTotal: 0 }
        })
      )
    )
  )()

  const logger = { info: vi.fn(), warn: vi.fn() }

  const table = await aggregateWasteBalanceTable({
    ledgerRepository,
    summaryLogRowStatesRepository,
    organisationReadRepository: createInMemoryOrganisationReadRepository(
      readModelOrganisations.map(servedOf)
    )(),
    reportsRepository,
    logger: partialMock(logger),
    year: yearOf(months[0]),
    months,
    now
  })

  return { table, logger }
}

/** @type {PublishedWasteBalanceFigures & OperatorCounts} */
const NO_ACTIVITY = {
  totalCredited: 0,
  eligibleForWasteBalance: 0,
  sentOnDeductions: 0,
  netCredit: 0,
  operatorCount: 0,
  submittingOperatorCount: 0
}

/**
 * A material's exporter and reprocessor rows, leaving out the row merging them.
 *
 * @template T
 * @param {EveryRow<T>} byAccreditationType
 * @returns {[WasteBalanceRowType, T][]}
 */
const separateRows = (byAccreditationType) =>
  SEPARATE_ROWS.map((accreditationType) => [
    accreditationType,
    byAccreditationType[accreditationType]
  ])

/**
 * The cells something was reported into, flattened to one row each, without
 * their operator counts. The table carries a zero cell for every other
 * combination, and a merged row beside each pair, which these tests are not
 * about.
 *
 * @param {AggregateWasteBalanceTable} table
 */
const reported = (table) =>
  Object.entries(table.data.months).flatMap(([month, { figures }]) =>
    Object.entries(figures).flatMap(([material, byAccreditationType]) =>
      separateRows(byAccreditationType)
        .filter(
          ([, cell]) => cell.totalCredited !== 0 || cell.sentOnDeductions !== 0
        )
        .map(
          ([
            accreditationType,
            {
              operatorCount: _operators,
              submittingOperatorCount: _submitting,
              ...cell
            }
          ]) => ({ material, accreditationType, month, ...cell })
        )
    )
  )

/**
 * One of the operator counts of every cell where it is not zero, keyed
 * `month material type`.
 *
 * @param {AggregateWasteBalanceTable} table
 * @param {'operatorCount' | 'submittingOperatorCount'} [count]
 */
const operatorCounts = (table, count = 'operatorCount') =>
  Object.fromEntries(
    Object.entries(table.data.months).flatMap(([month, { figures }]) =>
      Object.entries(figures).flatMap(([material, byAccreditationType]) =>
        separateRows(byAccreditationType)
          .filter(([, cell]) => cell[count] !== 0)
          .map(([accreditationType, cell]) => [
            `${month} ${material} ${accreditationType}`,
            cell[count]
          ])
      )
    )
  )

/**
 * @param {AggregateWasteBalanceTable} table
 */
const submittingOperatorCounts = (table) =>
  operatorCounts(table, 'submittingOperatorCount')

/**
 * The operator counts of every row's whole-period total that any operator
 * was accredited for, keyed `material type`.
 *
 * @param {AggregateWasteBalanceTable} table
 */
const periodOperatorCounts = (table) =>
  Object.fromEntries(
    Object.entries(table.data.period.operatorCounts).flatMap(
      ([material, byAccreditationType]) =>
        separateRows(byAccreditationType)
          .filter(([, counts]) => counts.operatorCount !== 0)
          .map(([accreditationType, counts]) => [
            `${material} ${accreditationType}`,
            counts
          ])
    )
  )

/**
 * The monthly report counts the table carries, one pair per month served and
 * one for the period.
 *
 * @param {AggregateWasteBalanceTable} table
 */
const monthlyReports = ({ data: { months, period } }) => ({
  byMonth: Object.fromEntries(
    Object.entries(months).map(([month, { reports }]) => [month, reports])
  ),
  period: period.reports
})

describe('aggregateWasteBalanceTable', () => {
  it('stamps the clock it was given', async () => {
    const { table } = await run({ organisations: [], submissions: [] })

    expect(table.meta).toStrictEqual({ generatedAt: NOW.toISOString() })
  })

  describe('the monthly reports the figures include', () => {
    const sum = (/** @type {number[]} */ counts) =>
      counts.reduce((total, count) => total + count, 0)

    /**
     * One pair of counts per month of the first half of 2026, and their sum.
     *
     * @param {number[]} expected
     * @param {number[]} submitted
     */
    const perMonth = (expected, submitted) => ({
      byMonth: Object.fromEntries(
        JANUARY_TO_JUNE_2026.map((month, i) => [
          month,
          { expected: expected[i], submitted: submitted[i] }
        ])
      ),
      period: { expected: sum(expected), submitted: sum(submitted) }
    })

    it('expects one report per accredited registration for every month served', async () => {
      const first = makeOperator({ orgId: 500020 })
      const second = makeOperator({ orgId: 500021 })

      const { table } = await run({
        organisations: [first.organisation, second.organisation],
        submissions: []
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([2, 2, 2, 2, 2, 2], [0, 0, 0, 0, 0, 0])
      )
    })

    it('counts the reports that were submitted', async () => {
      const operator = makeOperator({ orgId: 500022 })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [],
        reports: [monthlyReport(operator, 1), monthlyReport(operator, 2)]
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([1, 1, 1, 1, 1, 1], [1, 1, 0, 0, 0, 0])
      )
    })

    it('still counts a report that was submitted and then unsubmitted, as the public register does', async () => {
      const operator = makeOperator({ orgId: 500026 })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [],
        unsubmittedReports: [monthlyReport(operator, 1)]
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([1, 1, 1, 1, 1, 1], [1, 0, 0, 0, 0, 0])
      )
    })

    it('counts every month served, including one UTC has not yet left', async () => {
      const operator = makeOperator({ orgId: 500027 })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [],
        now: new Date('2026-06-30T23:30:00.000Z')
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([1, 1, 1, 1, 1, 1], [0, 0, 0, 0, 0, 0])
      )
    })

    it('expects reports only from the month the accreditation began', async () => {
      const operator = makeOperator({
        orgId: 500023,
        validFrom: '2026-05-01',
        validTo: '2026-12-31'
      })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: []
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([0, 0, 0, 0, 1, 1], [0, 0, 0, 0, 0, 0])
      )
    })

    it('expects reports for the months before the accreditation was cancelled, not the month it was cancelled in, and counts those it filed', async () => {
      const operator = makeOperator({ orgId: 500027 })

      const { table } = await run({
        organisations: [cancelledOn(operator.organisation, '2026-03-20')],
        submissions: [],
        reports: [monthlyReport(operator, 1), monthlyReport(operator, 4)]
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([1, 1, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0])
      )
    })

    it('expects nothing of the months between a cancellation and a reinstatement', async () => {
      const operator = makeOperator({ orgId: 500031 })

      const { table } = await run({
        organisations: [
          reinstatedOn(
            cancelledOn(operator.organisation, '2026-02-10'),
            '2026-05-01'
          )
        ],
        submissions: []
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([1, 0, 0, 0, 1, 1], [0, 0, 0, 0, 0, 0])
      )
    })

    it('trims at each cancellation when an accreditation has had two', async () => {
      const operator = makeOperator({ orgId: 500032 })

      const { table } = await run({
        organisations: [
          cancelledOn(
            reinstatedOn(
              cancelledOn(operator.organisation, '2026-02-10'),
              '2026-04-01'
            ),
            '2026-06-15'
          )
        ],
        submissions: []
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([1, 0, 0, 1, 1, 0], [0, 0, 0, 0, 0, 0])
      )
    })

    it('expects nothing of an accreditation whose approval was reverted', async () => {
      const operator = makeOperator({ orgId: 500029 })

      const { table } = await run({
        organisations: [approvalReverted(operator)],
        submissions: []
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0])
      )
    })

    it('expects nothing of an accreditation that was never granted', async () => {
      const operator = makeOperator({ orgId: 500028 })

      const { table } = await run({
        organisations: [neverAccredited(operator)],
        submissions: []
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0])
      )
    })

    it('counts only the months served', async () => {
      const operator = makeOperator({ orgId: 500024 })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [],
        reports: [monthlyReport(operator, 2)],
        // @ts-expect-error a served month is minted by toYearMonth, never a bare string
        months: ['2026-01']
      })

      expect(monthlyReports(table)).toEqual({
        byMonth: { '2026-01': { expected: 1, submitted: 0 } },
        period: { expected: 1, submitted: 0 }
      })
    })

    it('expects nothing of a registered-only operator, which reports quarterly', async () => {
      const operator = makeOperator({ orgId: 500025 })

      const { table } = await run({
        organisations: [registeredOnly(operator)],
        submissions: []
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0])
      )
    })

    it('expects nothing of a test organisation', async () => {
      const operator = makeOperator({ orgId: TEST_ORG_ID })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [],
        reports: [monthlyReport(operator, 1)]
      })

      expect(monthlyReports(table)).toEqual(
        perMonth([0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0])
      )
    })
  })

  describe('the operator count', () => {
    /**
     * @param {number} count
     * @param {string} [cell] - `material type`, as `operatorCounts` keys it
     */
    const everyMonth = (count, cell = 'plastic reprocessor') =>
      Object.fromEntries(
        JANUARY_TO_JUNE_2026.map((month) => [`${month} ${cell}`, count])
      )

    /**
     * One operator holding every registration and accreditation of the
     * given operators.
     *
     * @param {ReturnType<typeof makeOperator>} first
     * @param {ReturnType<typeof makeOperator>} second
     */
    const oneBusiness = ({ organisation }, { organisation: other }) =>
      serving(
        {
          ...organisation,
          registrations: [
            ...organisation.registrations,
            ...other.registrations
          ],
          accreditations: [
            ...organisation.accreditations,
            ...other.accreditations
          ]
        },
        {
          ...servedOf(organisation),
          registrations: {
            ...servedOf(organisation).registrations,
            ...servedOf(other).registrations
          }
        }
      )

    it('counts every operator owed a report for the month, whether or not the figure includes its tonnage', async () => {
      const crediting = makeOperator({ orgId: 500030 })
      const silent = makeOperator({ orgId: 500031 })

      const { table } = await run({
        organisations: [crediting.organisation, silent.organisation],
        submissions: [
          {
            ...crediting,
            rows: [
              receivedRow('row-1', '2026-02-10', 40),
              sentOnRow('row-2', '2026-02-20', 10)
            ]
          }
        ]
      })

      expect(operatorCounts(table)).toEqual(everyMonth(2))
      expect(submittingOperatorCounts(table)).toEqual({
        '2026-02 plastic reprocessor': 1
      })
    })

    it('counts a suspended operator, which still owes its reports', async () => {
      const suspended = withAccreditationStatus(
        makeOperator({ orgId: 500032 }).organisation,
        ACCREDITATION_STATUS.SUSPENDED,
        [{ status: ACCREDITATION_STATUS.SUSPENDED, updatedAt: '2026-01-10' }]
      )

      const { table } = await run({
        organisations: [suspended],
        submissions: []
      })

      expect(operatorCounts(table)).toEqual(everyMonth(1))
    })

    it('leaves an operator out of a month its accreditation stood cancelled throughout', async () => {
      const reinstated = reinstatedOn(
        cancelledOn(makeOperator({ orgId: 500033 }).organisation, '2026-01-20'),
        '2026-03-01'
      )

      const { table } = await run({
        organisations: [reinstated],
        submissions: []
      })

      const { '2026-02 plastic reprocessor': _february, ...otherMonths } =
        everyMonth(1)
      expect(operatorCounts(table)).toEqual(otherMonths)
    })

    it('leaves an operator out of a month it stood cancelled throughout, though the figure includes tonnage it sent on that month', async () => {
      const operator = makeOperator({ orgId: 500047 })
      const reinstated = reinstatedOn(
        cancelledOn(operator.organisation, '2026-01-20'),
        '2026-03-01'
      )

      const { table } = await run({
        organisations: [reinstated],
        submissions: [
          { ...operator, rows: [sentOnRow('row-1', '2026-02-20', 10)] }
        ]
      })

      const { '2026-02 plastic reprocessor': _february, ...otherMonths } =
        everyMonth(1)
      expect(submittingOperatorCounts(table)).toEqual({
        '2026-02 plastic reprocessor': 1
      })
      expect(operatorCounts(table)).toEqual(otherMonths)
    })

    it('counts an operator in the month its accreditation was cancelled in, though that month owes no report', async () => {
      const cancelled = cancelledOn(
        makeOperator({ orgId: 500046 }).organisation,
        '2026-03-20'
      )

      const { table } = await run({
        organisations: [cancelled],
        submissions: []
      })

      expect(operatorCounts(table)).toEqual({
        '2026-01 plastic reprocessor': 1,
        '2026-02 plastic reprocessor': 1,
        '2026-03 plastic reprocessor': 1
      })
    })

    it('counts as submitting only an operator whose tonnage moves the net credit', async () => {
      const eligible = makeOperator({ orgId: 500034 })
      const suspendedOperator = makeOperator({ orgId: 500045 })
      const suspended = withAccreditationStatus(
        suspendedOperator.organisation,
        ACCREDITATION_STATUS.SUSPENDED,
        [{ status: ACCREDITATION_STATUS.SUSPENDED, updatedAt: '2026-01-10' }]
      )

      const { table } = await run({
        organisations: [eligible.organisation, suspended],
        submissions: [
          { ...eligible, rows: [receivedRow('row-1', '2026-02-10', 40)] },
          {
            ...suspendedOperator,
            rows: [receivedRow('row-1', '2026-02-10', 60)]
          }
        ]
      })

      expect(reported(table)).toEqual([
        expect.objectContaining({
          month: '2026-02',
          totalCredited: 100,
          netCredit: 40
        })
      ])
      expect(operatorCounts(table)).toEqual(everyMonth(2))
      expect(submittingOperatorCounts(table)).toEqual({
        '2026-02 plastic reprocessor': 1
      })
    })

    it('counts as submitting an operator whose only tonnage in the month is sent on', async () => {
      const operator = makeOperator({ orgId: 500046 })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [
          { ...operator, rows: [sentOnRow('row-1', '2026-02-20', 10)] }
        ]
      })

      expect(submittingOperatorCounts(table)).toEqual({
        '2026-02 plastic reprocessor': 1
      })
    })

    it('leaves out an operator whose tonnage the waste balance leaves out', async () => {
      const testOrganisation = makeOperator({ orgId: TEST_ORG_ID })
      const registered = makeOperator({ orgId: 500035 })

      const { table } = await run({
        organisations: [
          testOrganisation.organisation,
          registeredOnly(registered)
        ],
        submissions: [
          {
            ...testOrganisation,
            rows: [receivedRow('row-1', '2026-02-10', 40)]
          },
          {
            ledgerId: {
              ...registered.ledgerId,
              accreditationId: null,
              accreditationNumber: null
            },
            summaryLogId: registered.summaryLogId,
            rows: [receivedRow('row-1', '2026-02-10', 60)]
          }
        ]
      })

      expect(reported(table)).toEqual([])
      expect(operatorCounts(table)).toEqual({})
    })

    it('counts an operator with sites in two nations once', async () => {
      const englishSite = makeOperator({
        orgId: 500036,
        regulator: REGULATOR.EA
      })
      const scottishSite = makeOperator({
        orgId: 500037,
        regulator: REGULATOR.SEPA
      })
      const twoNations = oneBusiness(englishSite, scottishSite)
      const englishOnly = makeOperator({ orgId: 500038 })

      const { table } = await run({
        organisations: [twoNations, englishOnly.organisation],
        submissions: [
          { ...englishSite, rows: [receivedRow('row-1', '2026-02-10', 40)] },
          {
            ...scottishSite,
            ledgerId: {
              ...scottishSite.ledgerId,
              organisationId: twoNations.id,
              organisationNumber: englishSite.ledgerId.organisationNumber
            },
            rows: [receivedRow('row-1', '2026-02-20', 60)]
          }
        ]
      })

      expect(reported(table)).toEqual([
        expect.objectContaining({ month: '2026-02', totalCredited: 100 })
      ])
      expect(operatorCounts(table)).toEqual(everyMonth(2))
      expect(submittingOperatorCounts(table)).toEqual({
        '2026-02 plastic reprocessor': 1
      })
    })

    it('counts an operator accredited as both exporter and reprocessor once in the row merging them', async () => {
      const reprocessing = makeOperator({ orgId: 500052 })
      const exporting = makeOperator({
        orgId: 500053,
        wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER,
        reprocessingType: undefined
      })
      const both = oneBusiness(reprocessing, exporting)
      const another = makeOperator({ orgId: 500054 })

      const { table } = await run({
        organisations: [both, another.organisation],
        submissions: []
      })

      expect(operatorCounts(table)).toEqual({
        ...everyMonth(2, 'plastic reprocessor'),
        ...everyMonth(1, 'plastic exporter')
      })
      for (const { figures } of Object.values(table.data.months)) {
        expect(figures.plastic[EXPORTER_AND_REPROCESSOR].operatorCount).toBe(2)
      }
      expect(
        table.data.period.operatorCounts.plastic[EXPORTER_AND_REPROCESSOR]
      ).toEqual({ operatorCount: 2, submittingOperatorCount: 0 })
    })

    it('counts each operator once across the period, however many months it contributes to', async () => {
      const crediting = makeOperator({ orgId: 500041 })
      const silent = makeOperator({ orgId: 500042 })

      const { table } = await run({
        organisations: [crediting.organisation, silent.organisation],
        submissions: [
          {
            ...crediting,
            rows: [
              receivedRow('row-1', '2026-02-10', 40),
              receivedRow('row-2', '2026-03-10', 60)
            ]
          }
        ]
      })

      expect(operatorCounts(table)).toEqual(everyMonth(2))
      expect(periodOperatorCounts(table)).toEqual({
        'plastic reprocessor': { operatorCount: 2, submittingOperatorCount: 1 }
      })
      expect(
        table.data.period.operatorCounts[MATERIAL.WOOD][
          WASTE_PROCESSING_TYPE.EXPORTER
        ]
      ).toEqual({ operatorCount: 0, submittingOperatorCount: 0 })
    })

    it('counts an operator in the period of a row it joins partway through', async () => {
      const early = makeOperator({ orgId: 500043 })
      const late = makeOperator({ orgId: 500044, validFrom: '2026-05-01' })

      const { table } = await run({
        organisations: [early.organisation, late.organisation],
        submissions: []
      })

      expect(operatorCounts(table)).toEqual({
        ...everyMonth(1),
        '2026-05 plastic reprocessor': 2,
        '2026-06 plastic reprocessor': 2
      })
      expect(periodOperatorCounts(table)).toEqual({
        'plastic reprocessor': { operatorCount: 2, submittingOperatorCount: 0 }
      })
    })

    it('counts an operator in the month its accreditation was cancelled partway through', async () => {
      const cancelled = cancelledOn(
        makeOperator({ orgId: 500049 }).organisation,
        '2026-02-10'
      )

      const { table } = await run({
        organisations: [cancelled],
        submissions: []
      })

      expect(operatorCounts(table)).toEqual({
        '2026-01 plastic reprocessor': 1,
        '2026-02 plastic reprocessor': 1
      })
    })

    it('leaves out an operator whose cancelled accreditation holds no validity window', async () => {
      const cancelled = cancelledOn(
        makeOperator({ orgId: 500050 }).organisation,
        '2026-02-10'
      )
      const withoutWindow = serving(
        {
          ...cancelled,
          accreditations: cancelled.accreditations.map(
            ({ validFrom: _validFrom, validTo: _validTo, ...accreditation }) =>
              accreditation
          )
        },
        servedWith(cancelled, asRegisteredOnly)
      )

      const { table } = await run({
        organisations: [withoutWindow],
        submissions: []
      })

      expect(operatorCounts(table)).toEqual({})
    })

    it('counts an operator in each material it reports', async () => {
      const plastic = makeOperator({ orgId: 500039 })
      const paper = makeOperator({ orgId: 500040, material: MATERIAL.PAPER })

      const { table } = await run({
        organisations: [oneBusiness(plastic, paper)],
        submissions: []
      })

      expect(operatorCounts(table)).toEqual({
        ...everyMonth(1),
        ...everyMonth(1, 'paper reprocessor')
      })
    })
  })

  describe('the published grid', () => {
    it('carries a cell for every month, material and accreditation type, whatever was reported', async () => {
      const { table } = await run({ organisations: [], submissions: [] })

      expect(Object.keys(table.data.months)).toEqual(JANUARY_TO_JUNE_2026)
      for (const { figures } of Object.values(table.data.months)) {
        expect(Object.keys(figures)).toEqual(TONNAGE_MONITORING_MATERIALS)
        for (const byAccreditationType of Object.values(figures)) {
          expect(Object.keys(byAccreditationType)).toEqual([
            ...Object.values(WASTE_PROCESSING_TYPE),
            EXPORTER_AND_REPROCESSOR
          ])
        }
      }
    })

    it('serves zeroes for a combination the ledger holds nothing for', async () => {
      const operator = makeOperator({ orgId: 500014 })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [
          { ...operator, rows: [receivedRow('row-1', '2026-02-10', 40)] }
        ]
      })

      for (const month of JANUARY_TO_JUNE_2026) {
        expect(table.data.months[month].figures.wood.exporter).toEqual(
          NO_ACTIVITY
        )
      }
    })
  })

  it('sums two operators of the same material, type and month into one cell', async () => {
    const first = makeOperator({ orgId: 500001 })
    const second = makeOperator({ orgId: 500002 })

    const { table } = await run({
      organisations: [first.organisation, second.organisation],
      submissions: [
        { ...first, rows: [receivedRow('row-1', '2026-02-10', 40)] },
        { ...second, rows: [receivedRow('row-1', '2026-02-20', 60)] }
      ]
    })

    expect(reported(table)).toEqual([
      {
        material: MATERIAL.PLASTIC,
        accreditationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
        month: '2026-02',
        totalCredited: 100,
        eligibleForWasteBalance: 100,
        sentOnDeductions: 0,
        netCredit: 100
      }
    ])
  })

  it('derives eligibility against the accreditation as it stands, not the stamp the row carries', async () => {
    const operator = makeOperator({
      orgId: 500003,
      validFrom: '2026-05-01',
      validTo: '2026-12-31'
    })

    const { table } = await run({
      organisations: [operator.organisation],
      submissions: [
        {
          ...operator,
          rows: [
            receivedRow('row-1', '2026-02-10', 40),
            receivedRow('row-2', '2026-06-10', 60)
          ]
        }
      ]
    })

    expect(reported(table)).toEqual([
      {
        material: MATERIAL.PLASTIC,
        accreditationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
        month: '2026-02',
        totalCredited: 40,
        eligibleForWasteBalance: 0,
        sentOnDeductions: 0,
        netCredit: 0
      },
      {
        material: MATERIAL.PLASTIC,
        accreditationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
        month: '2026-06',
        totalCredited: 60,
        eligibleForWasteBalance: 60,
        sentOnDeductions: 0,
        netCredit: 60
      }
    ])
  })

  it('subtracts the sent-on deductions of the month they left site', async () => {
    const operator = makeOperator({ orgId: 500004 })

    const { table } = await run({
      organisations: [operator.organisation],
      submissions: [
        {
          ...operator,
          rows: [
            receivedRow('row-1', '2026-03-10', 100),
            sentOnRow('row-2', '2026-03-25', 30)
          ]
        }
      ]
    })

    expect(reported(table)).toEqual([
      {
        material: MATERIAL.PLASTIC,
        accreditationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
        month: '2026-03',
        totalCredited: 100,
        eligibleForWasteBalance: 100,
        sentOnDeductions: 30,
        netCredit: 70
      }
    ])
  })

  describe('an accreditation held outside re-ex', () => {
    it("publishes its ledger's figures under its registration, eligible from its approval", async () => {
      const operator = makeOperator({ orgId: 500061 })
      const accreditationNumber = toAccreditationNumber('ACC-EXT-500061')

      const { table } = await run({
        organisations: [
          heldOutside(operator, accreditationNumber, '2026-03-01')
        ],
        submissions: [
          {
            ledgerId: {
              ...operator.ledgerId,
              accreditationId: null,
              accreditationNumber
            },
            summaryLogId: operator.summaryLogId,
            rows: [
              receivedRow('row-1', '2026-02-10', 40),
              receivedRow('row-2', '2026-03-10', 100)
            ]
          }
        ]
      })

      expect(
        table.data.period.figures[MATERIAL.PLASTIC][
          WASTE_PROCESSING_TYPE.REPROCESSOR
        ]
      ).toEqual({
        totalCredited: 140,
        eligibleForWasteBalance: 100,
        sentOnDeductions: 0,
        netCredit: 100
      })
      expect(
        table.data.period.operatorCounts[MATERIAL.PLASTIC][
          WASTE_PROCESSING_TYPE.REPROCESSOR
        ]
      ).toEqual({ operatorCount: 1, submittingOperatorCount: 1 })
    })
  })

  describe('an exported load', () => {
    /**
     * @param {OverseasSite} site
     */
    const eligibleExportTo = async (site) => {
      const exporter = makeOperator({
        orgId: 500064,
        wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER,
        reprocessingType: undefined,
        overseasSites: { '099': { overseasSiteId: site.id } },
        siteApproved: site.validFrom !== undefined
      })

      const { table } = await run({
        organisations: [exporter.organisation],
        submissions: [
          { ...exporter, rows: [exportedRow('row-1', '2026-02-10', 30)] }
        ]
      })

      return table.data.months[toYearMonth('2026-02')].figures[
        MATERIAL.PLASTIC
      ][WASTE_PROCESSING_TYPE.EXPORTER].eligibleForWasteBalance
    }

    it('is eligible when its overseas site was approved by the date of export', async () => {
      expect(await eligibleExportTo(approvedOverseasSite)).toBe(30)
    })

    it('is not eligible when its overseas site is still awaiting approval', async () => {
      const { validFrom: _validFrom, ...pendingSite } = approvedOverseasSite

      expect(await eligibleExportTo(pendingSite)).toBe(0)
    })
  })

  describe('an accreditation approved before its scheme year', () => {
    it('holds a load dated before the year outside its window', async () => {
      const operator = makeOperator({ orgId: 500063 })
      const accreditationNumber = toAccreditationNumber('ACC-EXT-500063')

      const { table } = await run({
        organisations: [
          heldOutside(operator, accreditationNumber, '2025-12-01')
        ],
        submissions: [
          {
            ledgerId: {
              ...operator.ledgerId,
              accreditationId: null,
              accreditationNumber
            },
            summaryLogId: operator.summaryLogId,
            rows: [receivedRow('row-1', '2025-12-10', 40)]
          }
        ],
        months: [toYearMonth('2025-12')]
      })

      expect(
        table.data.months[toYearMonth('2025-12')].figures[MATERIAL.PLASTIC][
          WASTE_PROCESSING_TYPE.REPROCESSOR
        ].eligibleForWasteBalance
      ).toBe(0)
    })
  })

  describe('an accreditation whose approval was reverted and given again', () => {
    it('is eligible only from the approval that holds', async () => {
      const operator = makeOperator({ orgId: 500066, validFrom: '2026-05-01' })

      const { table } = await run({
        organisations: [
          withAccreditationStatus(
            operator.organisation,
            ACCREDITATION_STATUS.APPROVED,
            [
              { status: ACCREDITATION_STATUS.CREATED, updatedAt: '2026-02-01' },
              { status: ACCREDITATION_STATUS.APPROVED, updatedAt: '2026-04-20' }
            ],
            servedOf(operator.organisation)
          )
        ],
        submissions: [
          {
            ...operator,
            rows: [
              receivedRow('row-1', '2026-03-10', 50),
              receivedRow('row-2', '2026-06-10', 70)
            ]
          }
        ]
      })

      expect(
        table.data.period.figures[MATERIAL.PLASTIC][
          WASTE_PROCESSING_TYPE.REPROCESSOR
        ]
      ).toEqual({
        totalCredited: 120,
        eligibleForWasteBalance: 70,
        sentOnDeductions: 0,
        netCredit: 70
      })
    })
  })

  describe("each row's total across the period", () => {
    it('sums every month served, with the net credit of the sum', async () => {
      const operator = makeOperator({ orgId: 500045 })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [
          {
            ...operator,
            rows: [
              receivedRow('row-1', '2026-02-10', 40.25),
              receivedRow('row-2', '2026-03-10', 100.5),
              sentOnRow('row-3', '2026-03-25', 30.1)
            ]
          }
        ]
      })

      expect(
        table.data.period.figures[MATERIAL.PLASTIC][
          WASTE_PROCESSING_TYPE.REPROCESSOR
        ]
      ).toEqual({
        totalCredited: 140.75,
        eligibleForWasteBalance: 140.75,
        sentOnDeductions: 30.1,
        netCredit: 110.65
      })
    })

    it('leaves out a month the period does not serve', async () => {
      const operator = makeOperator({ orgId: 500046 })

      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [
          {
            ...operator,
            rows: [
              receivedRow('row-1', '2026-02-10', 40),
              receivedRow('row-2', '2026-07-10', 999)
            ]
          }
        ]
      })

      expect(
        table.data.period.figures[MATERIAL.PLASTIC][
          WASTE_PROCESSING_TYPE.REPROCESSOR
        ].netCredit
      ).toBe(40)
    })

    it('is zero for a combination nothing was reported into', async () => {
      const { table } = await run({ organisations: [], submissions: [] })

      expect(
        table.data.period.figures[MATERIAL.WOOD][WASTE_PROCESSING_TYPE.EXPORTER]
      ).toEqual({
        totalCredited: 0,
        eligibleForWasteBalance: 0,
        sentOnDeductions: 0,
        netCredit: 0
      })
    })
  })

  it('publishes a glass registration the split reached under its process', async () => {
    const operator = makeOperator({
      orgId: 500013,
      material: MATERIAL.GLASS,
      glassRecyclingProcess: [GLASS_RECYCLING_PROCESS.GLASS_RE_MELT]
    })

    const { table } = await run({
      organisations: [operator.organisation],
      submissions: [
        { ...operator, rows: [receivedRow('row-1', '2026-03-10', 100)] }
      ]
    })

    expect(reported(table).map(({ material }) => material)).toEqual([
      GLASS_RECYCLING_PROCESS.GLASS_RE_MELT
    ])
  })

  it('ignores a table that does not count under the accreditation', async () => {
    const operator = makeOperator({ orgId: 500012 })

    const { table } = await run({
      organisations: [operator.organisation],
      submissions: [
        {
          ...operator,
          rows: [
            receivedRow('row-1', '2026-03-10', 100),
            processedRow('row-2', '2026-03-12', 90)
          ]
        }
      ]
    })

    expect(reported(table)).toEqual([
      {
        material: MATERIAL.PLASTIC,
        accreditationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
        month: '2026-03',
        totalCredited: 100,
        eligibleForWasteBalance: 100,
        sentOnDeductions: 0,
        netCredit: 100
      }
    ])
  })

  describe('a row with no usable date', () => {
    const operator = makeOperator({ orgId: 500011 })

    const withUndatedDeduction = () =>
      run({
        organisations: [operator.organisation],
        submissions: [
          {
            ...operator,
            rows: [
              receivedRow('row-1', '2026-03-10', 100),
              sentOnRow('row-2', '', 30),
              sentOnRow('row-3', 'not-a-date', 12.5)
            ]
          }
        ]
      })

    it('leaves it out of the deductions', async () => {
      const { table } = await withUndatedDeduction()

      expect(reported(table)).toEqual([
        {
          material: MATERIAL.PLASTIC,
          accreditationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
          month: '2026-03',
          totalCredited: 100,
          eligibleForWasteBalance: 100,
          sentOnDeductions: 0,
          netCredit: 100
        }
      ])
    })

    it('says how many were dropped and how much tonnage they carried', async () => {
      const { logger } = await withUndatedDeduction()

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('2 sent-on row(s) totalling 42.5'),
          event: expect.objectContaining({
            action: 'market_insights_undated_rows'
          })
        })
      )
    })

    it('says the count is not scoped to the months being served', async () => {
      const { logger } = await withUndatedDeduction()

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining(
            'spans every submission read rather than the months served alone'
          )
        })
      )
    })

    it('counts a dropped crediting row against the gross tonnage', async () => {
      const { table, logger } = await run({
        organisations: [operator.organisation],
        submissions: [{ ...operator, rows: [receivedRow('row-1', '', 100)] }]
      })

      expect(reported(table)).toEqual([])
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('1 crediting row(s) totalling 100')
        })
      )
    })

    it('says nothing when every deduction has a date', async () => {
      const { logger } = await run({
        organisations: [operator.organisation],
        submissions: [
          { ...operator, rows: [sentOnRow('row-2', '2026-03-25', 30)] }
        ]
      })

      expect(logger.warn).not.toHaveBeenCalled()
    })
  })

  describe('a row whose processing type has no template', () => {
    const operator = makeOperator({ orgId: 500012 })

    it('fails rather than leaving the row out', async () => {
      await expect(
        run({
          organisations: [operator.organisation],
          submissions: [
            {
              ...operator,
              rows: [
                {
                  ...receivedRow('row-1', '2026-03-10', 50),
                  processingType: 'UNKNOWN'
                }
              ]
            }
          ]
        })
      ).rejects.toThrow('No UNKNOWN summary log template for 2026')
    })
  })

  describe('a month after the window', () => {
    const operator = makeOperator({ orgId: 500012 })

    it('holds the row back rather than publishing it as supply', async () => {
      const { table } = await run({
        organisations: [operator.organisation],
        submissions: [
          {
            ...operator,
            rows: [
              receivedRow('row-1', '2026-06-10', 40),
              receivedRow('row-2', '2026-07-10', 999)
            ]
          }
        ]
      })

      expect(reported(table)).toEqual([
        {
          material: MATERIAL.PLASTIC,
          accreditationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
          month: '2026-06',
          totalCredited: 40,
          eligibleForWasteBalance: 40,
          sentOnDeductions: 0,
          netCredit: 40
        }
      ])
    })
  })

  it('separates materials and accreditation types into their own cells', async () => {
    const plasticReprocessor = makeOperator({ orgId: 500005 })
    const plasticExporter = makeOperator({
      orgId: 500006,
      wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER,
      reprocessingType: undefined,
      overseasSites: { '099': { overseasSiteId: 'site-1' } }
    })
    const paperReprocessor = makeOperator({
      orgId: 500007,
      material: MATERIAL.PAPER
    })

    const { table } = await run({
      organisations: [
        plasticReprocessor.organisation,
        plasticExporter.organisation,
        paperReprocessor.organisation
      ],
      submissions: [
        {
          ...paperReprocessor,
          rows: [receivedRow('row-1', '2026-02-10', 10)]
        },
        {
          ...plasticReprocessor,
          rows: [receivedRow('row-1', '2026-02-10', 20)]
        },
        {
          ...plasticExporter,
          rows: [exportedRow('row-1', '2026-02-10', 30)]
        }
      ]
    })

    const { figures } = table.data.months[toYearMonth('2026-02')]
    expect(figures.paper.reprocessor.totalCredited).toBe(10)
    expect(figures.plastic.exporter.totalCredited).toBe(30)
    expect(figures.plastic.reprocessor.totalCredited).toBe(20)
    expect(reported(table)).toHaveLength(3)
  })

  it("sums a material's exporter and reprocessor figures into the row merging them", async () => {
    const reprocessor = makeOperator({ orgId: 500050 })
    const exporter = makeOperator({
      orgId: 500051,
      wasteProcessingType: WASTE_PROCESSING_TYPE.EXPORTER,
      reprocessingType: undefined,
      overseasSites: { '099': { overseasSiteId: 'site-1' } }
    })

    const { table } = await run({
      organisations: [reprocessor.organisation, exporter.organisation],
      submissions: [
        { ...reprocessor, rows: [receivedRow('row-1', '2026-02-10', 20)] },
        { ...exporter, rows: [exportedRow('row-1', '2026-03-10', 30)] }
      ]
    })

    /** @param {string} month */
    const merged = (month) =>
      table.data.months[toYearMonth(month)].figures.plastic[
        EXPORTER_AND_REPROCESSOR
      ]
    expect(merged('2026-02')).toEqual({
      totalCredited: 20,
      eligibleForWasteBalance: 20,
      sentOnDeductions: 0,
      netCredit: 20,
      operatorCount: 2,
      submittingOperatorCount: 1
    })
    expect(merged('2026-03')).toEqual(
      expect.objectContaining({ netCredit: 30, submittingOperatorCount: 1 })
    )
    expect(table.data.period.figures.plastic[EXPORTER_AND_REPROCESSOR]).toEqual(
      expect.objectContaining({ netCredit: 50 })
    )
    expect(
      table.data.period.operatorCounts.plastic[EXPORTER_AND_REPROCESSOR]
    ).toEqual({ operatorCount: 2, submittingOperatorCount: 2 })
  })

  it('leaves out a month before the window', async () => {
    const operator = makeOperator({
      orgId: 500008,
      validFrom: '2025-01-01',
      validTo: '2026-12-31'
    })

    const { table } = await run({
      organisations: [operator.organisation],
      submissions: [
        {
          ...operator,
          rows: [
            receivedRow('row-1', '2025-11-10', 40),
            receivedRow('row-2', '2026-01-10', 60)
          ]
        }
      ]
    })

    expect(reported(table).map((row) => row.month)).toEqual(['2026-01'])
  })

  it('leaves out a test organisation without remarking on it', async () => {
    const operator = makeOperator({ orgId: TEST_ORG_ID })

    const { table, logger } = await run({
      organisations: [operator.organisation],
      submissions: [
        { ...operator, rows: [receivedRow('row-1', '2026-02-10', 40)] }
      ]
    })

    expect(reported(table)).toEqual([])
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('names the partition it left out when the accreditation no longer resolves', async () => {
    const operator = makeOperator({ orgId: 500009 })

    const { table, logger } = await run({
      organisations: [],
      submissions: [
        { ...operator, rows: [receivedRow('row-1', '2026-02-10', 40)] }
      ]
    })

    expect(reported(table)).toEqual([])
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('ACC-500009 for 2026'),
        event: expect.objectContaining({
          action: 'market_insights_partition_unmatched',
          reference: 'ACC-500009'
        })
      })
    )
  })

  it('leaves out and names the partition of an accreditation whose approval was reverted, as the read model does not serve it', async () => {
    const operator = makeOperator({ orgId: 500067 })

    const { table, logger } = await run({
      organisations: [approvalReverted(operator)],
      submissions: [
        { ...operator, rows: [receivedRow('row-1', '2026-02-10', 40)] }
      ]
    })

    expect(reported(table)).toEqual([])
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({
          action: 'market_insights_partition_unmatched',
          reference: 'ACC-500067'
        })
      })
    )
  })

  it('leaves out a registered-only partition sharing a summary log with an accredited one', async () => {
    const operator = makeOperator({ orgId: 500010 })
    const registeredOnly = {
      ledgerId: {
        ...operator.ledgerId,
        accreditationId: null,
        accreditationNumber: null
      },
      summaryLogId: operator.summaryLogId
    }

    const { table } = await run({
      organisations: [operator.organisation],
      submissions: [
        { ...operator, rows: [receivedRow('row-1', '2026-02-10', 40)] },
        { ...registeredOnly, rows: [receivedRow('row-1', '2026-02-10', 999)] }
      ]
    })

    expect(reported(table)).toEqual([
      {
        material: MATERIAL.PLASTIC,
        accreditationType: WASTE_PROCESSING_TYPE.REPROCESSOR,
        month: '2026-02',
        totalCredited: 40,
        eligibleForWasteBalance: 40,
        sentOnDeductions: 0,
        netCredit: 40
      }
    ])
  })
})

describe('mergeRowsFromFewOperators', () => {
  const FEBRUARY = toYearMonth('2026-02')
  const MARCH = toYearMonth('2026-03')
  const NO_REPORTS = { expected: 0, submitted: 0 }
  const SEPARATE = Object.values(WASTE_PROCESSING_TYPE)

  /**
   * @param {number} netCredit
   * @param {number} operatorCount
   * @returns {PublishedWasteBalanceFigures & OperatorCounts}
   */
  const figure = (netCredit, operatorCount) => ({
    totalCredited: netCredit,
    eligibleForWasteBalance: netCredit,
    sentOnDeductions: 0,
    netCredit,
    operatorCount,
    submittingOperatorCount: operatorCount
  })

  const MERGED_FIGURE = figure(99, 4)

  /**
   * @typedef {Partial<EveryRow<PublishedWasteBalanceFigures & OperatorCounts>>} RowOverrides
   */

  /**
   * Every material's rows from three operators, its merged row distinct from
   * them, and plastic's rows overridden as given.
   *
   * @param {RowOverrides} plastic
   * @returns {Record<import('#domain/organisations/model.js').Material, EveryRow<PublishedWasteBalanceFigures & OperatorCounts>>}
   */
  const everyMaterial = (plastic) =>
    recordOf(TONNAGE_MONITORING_MATERIALS, (material) => ({
      reprocessor: figure(10, 3),
      exporter: figure(20, 3),
      [EXPORTER_AND_REPROCESSOR]: MERGED_FIGURE,
      ...(material === MATERIAL.PLASTIC ? plastic : {})
    }))

  /**
   * An aggregate over February and March, with plastic's February and period
   * figures overridden as given.
   *
   * @param {{ february?: RowOverrides, period?: RowOverrides }} [overrides] - plastic's rows
   * @returns {AggregateWasteBalanceTable}
   */
  const aggregate = ({ february = {}, period = {} } = {}) => {
    const periodFigures = everyMaterial(period)
    return {
      meta: { generatedAt: NOW.toISOString() },
      data: {
        months: {
          [FEBRUARY]: { reports: NO_REPORTS, figures: everyMaterial(february) },
          [MARCH]: { reports: NO_REPORTS, figures: everyMaterial({}) }
        },
        period: {
          reports: NO_REPORTS,
          figures: periodFigures,
          operatorCounts: recordOf(TONNAGE_MONITORING_MATERIALS, (material) =>
            recordOf([...SEPARATE_ROWS, ...MERGED_ROWS], (row) => {
              const { operatorCount, submittingOperatorCount } =
                periodFigures[material][row]
              return { operatorCount, submittingOperatorCount }
            })
          )
        }
      }
    }
  }

  /**
   * The rows each part of the table serves plastic as.
   *
   * @param {WasteBalanceTable} table
   */
  const plasticRows = ({ data: { months, period } }) => [
    ...Object.values(months).map(({ figures }) => Object.keys(figures.plastic)),
    Object.keys(period.figures.plastic),
    Object.keys(period.operatorCounts.plastic)
  ]

  const SERVED_SEPARATELY = Array(4).fill(SEPARATE)
  const SERVED_MERGED = Array(4).fill([EXPORTER_AND_REPROCESSOR])

  it('keeps separate rows for a material whose every figure comes from three or more operators', () => {
    const table = mergeRowsFromFewOperators(aggregate())

    expect(plasticRows(table)).toEqual(SERVED_SEPARATELY)
    expect(table.data.months[FEBRUARY].figures.plastic.exporter).toEqual(
      figure(20, 3)
    )
  })

  it.each([
    ['two operators', figure(20, 2)],
    ['one operator', figure(20, 1)],
    ['no accredited operator, though it holds tonnage', figure(20, 0)],
    ['two operators, though it holds no tonnage', figure(0, 2)],
    [
      'no accredited operator, though it holds gross tonnage that credits nothing',
      { ...figure(0, 0), totalCredited: 25 }
    ],
    [
      'no accredited operator, though its tonnage nets to zero',
      {
        ...figure(0, 0),
        totalCredited: 30,
        eligibleForWasteBalance: 30,
        sentOnDeductions: 30
      }
    ]
  ])(
    "merges a material's rows for the whole period where one month's figure comes from %s",
    (_, fewOperators) => {
      const table = mergeRowsFromFewOperators(
        aggregate({ february: { exporter: fewOperators } })
      )

      expect(plasticRows(table)).toEqual(SERVED_MERGED)
      expect(
        table.data.months[MARCH].figures.plastic[EXPORTER_AND_REPROCESSOR]
      ).toBe(MERGED_FIGURE)
      expect(table.data.period.figures.plastic[EXPORTER_AND_REPROCESSOR]).toBe(
        MERGED_FIGURE
      )
      expect(
        table.data.period.operatorCounts.plastic[EXPORTER_AND_REPROCESSOR]
      ).toEqual({ operatorCount: 4, submittingOperatorCount: 4 })
    }
  )

  it('keeps separate rows where a figure comes from no accredited operator and holds nothing', () => {
    const table = mergeRowsFromFewOperators(
      aggregate({ february: { exporter: figure(0, 0) } })
    )

    expect(plasticRows(table)).toEqual(SERVED_SEPARATELY)
  })

  it('leaves every other material as it is', () => {
    const table = mergeRowsFromFewOperators(
      aggregate({ february: { exporter: figure(20, 2) } })
    )

    expect(Object.keys(table.data.months[FEBRUARY].figures.paper)).toEqual(
      SEPARATE
    )
  })

  it('keeps the meta and the report counts', () => {
    const before = aggregate({ february: { exporter: figure(20, 2) } })

    const table = mergeRowsFromFewOperators(before)

    expect(table.meta).toBe(before.meta)
    expect(table.data.months[FEBRUARY].reports).toBe(NO_REPORTS)
    expect(table.data.period.reports).toBe(NO_REPORTS)
  })
})
