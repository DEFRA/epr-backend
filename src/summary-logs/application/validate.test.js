import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { calendarDate } from '#common/helpers/date-formatter.js'
import {
  SUMMARY_LOG_STATUS,
  UPLOAD_STATUS
} from '#summary-logs/domain/status.js'
import { PermanentError } from '#server/queue-consumer/permanent-error.js'
import { VALIDATION_CODE } from '#common/enums/validation.js'
import { CLASSIFICATION_REASON } from '#summary-logs/domain/table-schemas/shared/classification-reason.js'

import {
  createSummaryLogsValidator,
  MAX_VALIDATION_ISSUES,
  MAX_ACTUAL_LENGTH
} from './validate.js'
import { createEmptyLoadValidity } from './load-counts.js'
import {
  buildLedgerEvent,
  createInMemoryLedgerRepository
} from '#waste-balances/test-support.js'
import { LEDGER_EVENT_KIND } from '#waste-balances/repository/ledger-schema.js'
import {
  createInMemorySummaryLogRowStatesRepository,
  buildSummaryLogRowStateEntry,
  seedSummaryLogRowStates
} from '#waste-records/test-support.js'
import { createReportsService } from '#reports/application/report-service.js'
import { createInMemoryReportsRepository } from '#reports/test-support.js'
import { toYear } from '#common/helpers/dates/year.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import {TypedLogger} from '#common/helpers/logging/logger.js' */
/** @import {WasteBalanceLedgerId} from '#waste-balances/repository/ledger-schema.js' */

/**
 * The ledger the fixture summary log reads.
 *
 * @type {WasteBalanceLedgerId}
 */
const FIXTURE_LEDGER = {
  organisationNumber: toOrganisationNumber('500123'),
  registrationNumber: toRegistrationNumber('REG12345'),
  accreditationNumber: toAccreditationNumber('ACC12345'),
  year: toYear(2026)
}

/**
 * Seed a submitted summary log for a ledger: its row states and the
 * SUMMARY_LOG_SUBMITTED ledger event that resolves it as the head.
 *
 * @param {Object} params
 * @param {WasteBalanceLedgerId} params.ledgerId
 * @param {string} params.summaryLogId
 * @param {number} params.number - the submission's ledger position
 * @param {{ rowId: string, wasteRecordType?: string }[]} params.rows
 * @param {import('#waste-records/index.js').SummaryLogRowStatesRepository} params.summaryLogRowStatesRepository
 * @param {LaggingStores} params.laggingStores - the test's lagging stores, which hold the row states
 * @param {import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository} params.ledgerRepository
 */
const seedSubmittedSummaryLog = async ({
  ledgerId,
  summaryLogId,
  number,
  rows,
  summaryLogRowStatesRepository,
  laggingStores,
  ledgerRepository
}) => {
  await seedSummaryLogRowStates(
    summaryLogRowStatesRepository,
    laggingStores,
    ledgerId,
    rows.map((row) => buildSummaryLogRowStateEntry(row)),
    summaryLogId
  )
  await ledgerRepository.appendEvents([
    buildLedgerEvent({
      ...ledgerId,
      number,
      kind: LEDGER_EVENT_KIND.SUMMARY_LOG_SUBMITTED,
      payload: { summaryLogId, creditTotal: 0 }
    })
  ])
  await laggingStores.settled()
}

// ============================================================================
// Test Builders
// ============================================================================

const RECEIVED_LOADS_HEADERS = [
  // Waste balance fields (Section 1)
  'ROW_ID',
  'DATE_RECEIVED_FOR_REPROCESSING',
  'EWC_CODE',
  'DESCRIPTION_WASTE',
  'WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE',
  'GROSS_WEIGHT',
  'TARE_WEIGHT',
  'PALLET_WEIGHT',
  'NET_WEIGHT',
  'BAILING_WIRE_PROTOCOL',
  'HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION',
  'WEIGHT_OF_NON_TARGET_MATERIALS',
  'RECYCLABLE_PROPORTION_PERCENTAGE',
  'TONNAGE_RECEIVED_FOR_RECYCLING',
  // Supplementary fields (Sections 2 & 3)
  'SUPPLIER_NAME',
  'SUPPLIER_ADDRESS',
  'SUPPLIER_POSTCODE',
  'SUPPLIER_EMAIL',
  'SUPPLIER_PHONE_NUMBER',
  'ACTIVITIES_CARRIED_OUT_BY_SUPPLIER',
  'YOUR_REFERENCE',
  'WEIGHBRIDGE_TICKET',
  'CARRIER_NAME',
  'CBD_REG_NUMBER',
  'CARRIER_VEHICLE_REGISTRATION_NUMBER'
]

const buildMeta = (overrides = {}) => ({
  REGISTRATION_NUMBER: { value: 'REG12345' },
  PROCESSING_TYPE: { value: 'REPROCESSOR_INPUT' },
  TEMPLATE_VERSION: { value: 5 },
  MATERIAL: { value: 'Aluminium' },
  ACCREDITATION_NUMBER: { value: 'ACC12345' },
  ...overrides
})

const buildReceivedLoadRow = (overrides = {}) => ({
  // Waste balance fields (Section 1)
  ROW_ID: 10000,
  DATE_RECEIVED_FOR_REPROCESSING: '2026-05-28T00:00:00.000Z',
  EWC_CODE: '03 03 08',
  DESCRIPTION_WASTE: 'Glass - pre-sorted',
  WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: 'No',
  GROSS_WEIGHT: 1000,
  TARE_WEIGHT: 100,
  PALLET_WEIGHT: 50,
  NET_WEIGHT: 850,
  BAILING_WIRE_PROTOCOL: 'Yes',
  HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: 'Actual weight (100%)',
  WEIGHT_OF_NON_TARGET_MATERIALS: 50,
  RECYCLABLE_PROPORTION_PERCENTAGE: 0.85,
  TONNAGE_RECEIVED_FOR_RECYCLING: 678.98, // (850-50)*0.9985*0.85 with bailing wire
  // Supplementary fields (Sections 2 & 3)
  SUPPLIER_NAME: '',
  SUPPLIER_ADDRESS: '',
  SUPPLIER_POSTCODE: '',
  SUPPLIER_EMAIL: '',
  SUPPLIER_PHONE_NUMBER: '',
  ACTIVITIES_CARRIED_OUT_BY_SUPPLIER: '',
  YOUR_REFERENCE: '',
  WEIGHBRIDGE_TICKET: '',
  CARRIER_NAME: '',
  CBD_REG_NUMBER: '',
  CARRIER_VEHICLE_REGISTRATION_NUMBER: '',
  ...overrides
})

const rowToArray = (rowObject) =>
  RECEIVED_LOADS_HEADERS.map((header) => rowObject[header])

/**
 * @param {{
 *   rows?: (unknown[] | Record<string, unknown>)[],
 *   headers?: string[]
 * }} [options]
 */
const buildReceivedLoadsTable = ({
  rows = [],
  headers = RECEIVED_LOADS_HEADERS
} = {}) => ({
  location: { sheet: 'Received', row: 7, column: 'B' },
  headers,
  // Row 7 is the header row, so data rows start at row 8
  rows: rows.map((row, index) => ({
    rowNumber: 8 + index,
    values: Array.isArray(row) ? row : rowToArray(row)
  }))
})

const buildExtractedData = ({ meta = {}, data = {} } = {}) => ({
  meta: buildMeta(meta),
  data
})

// ============================================================================

/**
 * Every row detail in a loads-by-reporting-period breakdown.
 *
 * @param {unknown} value
 * @returns {{ rowId: string, exclusionReasons: string[] }[]}
 */
const rowDetailsIn = (value) => {
  if (Array.isArray(value)) {
    return value.flatMap(rowDetailsIn)
  }
  if (value && typeof value === 'object') {
    return 'exclusionReasons' in value
      ? [/** @type {any} */ (value)]
      : Object.values(value).flatMap(rowDetailsIn)
  }
  return []
}

const EXPORTER_RECEIVED_HEADERS = [
  'ROW_ID',
  'DATE_RECEIVED_FOR_EXPORT',
  'EWC_CODE',
  'DESCRIPTION_WASTE',
  'WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE',
  'GROSS_WEIGHT',
  'TARE_WEIGHT',
  'PALLET_WEIGHT',
  'NET_WEIGHT',
  'BAILING_WIRE_PROTOCOL',
  'HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION',
  'WEIGHT_OF_NON_TARGET_MATERIALS',
  'RECYCLABLE_PROPORTION_PERCENTAGE',
  'TONNAGE_RECEIVED_FOR_EXPORT',
  'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED',
  'DATE_OF_EXPORT',
  'BASEL_EXPORT_CODE',
  'CUSTOMS_CODES',
  'CONTAINER_NUMBER',
  'DATE_RECEIVED_BY_OSR',
  'OSR_ID',
  'DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE',
  'INTERIM_SITE_ID',
  'TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR',
  'EXPORT_CONTROLS',
  'WAS_THE_WASTE_REFUSED',
  'WAS_THE_WASTE_STOPPED',
  'DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED',
  'SUPPLIER_NAME',
  'SUPPLIER_ADDRESS',
  'SUPPLIER_POSTCODE',
  'SUPPLIER_EMAIL',
  'SUPPLIER_PHONE_NUMBER',
  'ACTIVITIES_CARRIED_OUT_BY_SUPPLIER',
  'YOUR_REFERENCE',
  'WEIGHBRIDGE_TICKET',
  'WASTE_TRANSFER_NOTE',
  'LOADING_SITE_NAME',
  'LOADING_SITE_ADDRESS',
  'LOADING_SITE_POSTCODE',
  'LOADING_SITE_EMAIL',
  'LOADING_SITE_PHONE_NUMBER',
  'CARRIER_NAME',
  'CBD',
  'CARRIER_VEHICLE_REGISTRATION_NUMBER',
  'OSR_NAME',
  'OSR_COUNTRY',
  'TONNAGE_RECEIVED_BY_OSR',
  'BILL_OF_LANDING_REFERENCE_NUMBER',
  'CUSTOMS_DECLARATION_NUMBER'
]

// The supplementary columns are not waste-balance fields, so leaving them
// empty still yields an INCLUDED row.
const exporterReceivedRow = (rowId, exportDate, receivedDate = '2026-01-01') =>
  EXPORTER_RECEIVED_HEADERS.map((h) => {
    if (h === 'ROW_ID') {
      return rowId
    }
    if (h === 'DATE_OF_EXPORT') {
      return exportDate
    }
    if (h === 'DATE_RECEIVED_FOR_EXPORT') {
      return receivedDate
    }
    if (h === 'EWC_CODE') {
      return '03 03 08'
    }
    if (h === 'DESCRIPTION_WASTE') {
      return 'Paper - other'
    }
    if (h === 'WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE') {
      return 'No'
    }
    if (h === 'GROSS_WEIGHT') {
      return 100
    }
    if (h === 'TARE_WEIGHT') {
      return 0
    }
    if (h === 'PALLET_WEIGHT') {
      return 0
    }
    if (h === 'NET_WEIGHT') {
      return 100
    }
    if (h === 'BAILING_WIRE_PROTOCOL') {
      return 'No'
    }
    if (h === 'HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION') {
      return 'Actual weight (100%)'
    }
    if (h === 'WEIGHT_OF_NON_TARGET_MATERIALS') {
      return 0
    }
    if (h === 'RECYCLABLE_PROPORTION_PERCENTAGE') {
      return 1
    }
    if (h === 'TONNAGE_RECEIVED_FOR_EXPORT') {
      return 100
    }
    if (h === 'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED') {
      return 100
    }
    if (h === 'BASEL_EXPORT_CODE') {
      return 'B3020'
    }
    if (h === 'CUSTOMS_CODES') {
      return '123456'
    }
    if (h === 'CONTAINER_NUMBER') {
      return 'CONT123'
    }
    if (h === 'DATE_RECEIVED_BY_OSR') {
      return '2026-01-15'
    }
    if (h === 'OSR_ID') {
      return 100
    }
    if (h === 'DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE') {
      return 'No'
    }
    if (h === 'INTERIM_SITE_ID') {
      return 100
    }
    if (h === 'TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR') {
      return 0
    }
    if (h === 'EXPORT_CONTROLS') {
      return 'Article 18 (Green list)'
    }
    return ''
  })

const mockLoggerInfo = vi.fn()
const mockLoggerWarn = vi.fn()
const mockLoggerError = vi.fn()

/** @type {TypedLogger} */
const logger = {
  info: (...args) => mockLoggerInfo(...args),
  warn: (...args) => mockLoggerWarn(...args),
  error: (...args) => mockLoggerError(...args),
  debug: vi.fn(),
  trace: vi.fn(),
  fatal: vi.fn(),
  child: () => logger
}

const mockRecordStatusTransition = vi.fn()
const mockRecordValidationDuration = vi.fn()
const mockRecordValidationIssues = vi.fn()
const mockRecordRowOutcome = vi.fn()

vi.mock('#summary-logs/application/metrics.js', () => ({
  summaryLogMetrics: {
    recordStatusTransition: (...args) => mockRecordStatusTransition(...args),
    recordValidationDuration: (...args) =>
      mockRecordValidationDuration(...args),
    recordValidationIssues: (...args) => mockRecordValidationIssues(...args),
    recordRowOutcome: (...args) => mockRecordRowOutcome(...args),
    recordLinkedRows: vi.fn(),
    recordRejectedLinkedRows: vi.fn(),
    recordAffectedLaterYearRows: vi.fn()
  }
}))

/** The version of the write that queued the validation */
const QUEUED_VERSION = 1

describe('SummaryLogsValidator', () => {
  let summaryLogExtractor
  let summaryLogsRepository
  /** @type {LaggingStores} */
  let laggingStores
  let summaryLogRowStatesRepository
  let ledgerRepository
  let validateSummaryLog
  let organisationReadRepository
  let summaryLogId
  let summaryLog

  /** The registration the read model serves, keyed by its number. */
  let served

  const serve = () =>
    organisationReadRepository.findByOrganisationNumberInYear.mockResolvedValue(
      {
        organisationNumber: FIXTURE_LEDGER.organisationNumber,
        registrations: { [served.registrationNumber]: served.registration }
      }
    )

  /**
   * The registration's accreditations: one for `year`, approved from
   * `approvedAt` and holding `status` today, listing `overseasSites` when
   * given, as an exporter's does.
   *
   * @param {{ accreditationNumber?: string, year: string, approvedAt: string, status?: string, overseasSites?: Record<string, any> }} params
   */
  const accreditationsFor = ({
    accreditationNumber = 'ACC12345',
    year,
    approvedAt,
    status = 'approved',
    overseasSites
  }) => {
    const at = new Date(approvedAt).toISOString()
    return {
      [year]: {
        accreditationNumber,
        status: {
          current: status,
          timeline: [{ status: 'approved', at, updatedAt: at }]
        },
        ...(overseasSites && { overseasSites }),
        year: toYear(Number(year))
      }
    }
  }

  /**
   * The read model serves the registration's accreditations as given,
   * replacing those it served.
   *
   * @param {Parameters<typeof accreditationsFor>[0] & { wasteProcessingType?: string }} params
   */
  const givenReadModelAccreditation = ({
    wasteProcessingType = served.registration.wasteProcessingType,
    ...accreditation
  }) => {
    served.registration = {
      ...served.registration,
      wasteProcessingType,
      accreditations: accreditationsFor(accreditation)
    }
    serve()
  }

  /**
   * The read model serves the registration, and its accreditation for the year
   * of the accreditation's `validFrom`, approved from then. Glass names its
   * recycling process, as the read model does.
   *
   * @param {Record<string, any>} registration
   */
  const givenRegistration = ({
    registrationNumber,
    wasteProcessingType,
    reprocessingType,
    material,
    glassRecyclingProcess,
    accreditation
  }) => {
    served = {
      registrationNumber,
      registration: {
        wasteProcessingType,
        ...(reprocessingType && { reprocessingType }),
        ...(wasteProcessingType === 'exporter' && { overseasSites: {} }),
        material: material === 'glass' ? glassRecyclingProcess[0] : material,
        accreditations: accreditation
          ? accreditationsFor({
              accreditationNumber: accreditation.accreditationNumber,
              year: accreditation.validFrom.slice(0, 4),
              approvedAt: accreditation.validFrom,
              ...(wasteProcessingType === 'exporter' && { overseasSites: {} })
            })
          : {}
      }
    }
    serve()
  }

  beforeEach(async () => {
    laggingStores = createLaggingStores()
    ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
    summaryLogRowStatesRepository = createInMemorySummaryLogRowStatesRepository(
      undefined,
      laggingStores
    )()

    summaryLogExtractor = {
      extract: vi.fn().mockResolvedValue({
        meta: buildMeta(),
        data: {}
      })
    }

    organisationReadRepository = { findByOrganisationNumberInYear: vi.fn() }
    givenRegistration({
      id: 'reg-123',
      registrationNumber: 'REG12345',
      wasteProcessingType: 'reprocessor',
      reprocessingType: 'input',
      material: 'aluminium',
      validFrom: '2026-01-01T00:00:00.000Z',
      accreditation: {
        accreditationNumber: 'ACC12345',
        validFrom: '2026-01-01T00:00:00.000Z',
        validTo: '2026-12-31T23:59:59.999Z',
        statusHistory: [
          { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
          { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
        ]
      }
    })

    summaryLogId = 'summary-log-123'

    summaryLog = {
      status: SUMMARY_LOG_STATUS.VALIDATING,
      organisationId: 'org-123',
      registrationId: 'reg-123',
      organisationNumber: FIXTURE_LEDGER.organisationNumber,
      registrationNumber: FIXTURE_LEDGER.registrationNumber,
      accreditationNumber: FIXTURE_LEDGER.accreditationNumber,
      year: FIXTURE_LEDGER.year,
      createdAt: '2026-06-01T09:00:00.000Z',
      file: {
        id: 'file-123',
        name: 'test.xlsx',
        status: UPLOAD_STATUS.COMPLETE,
        s3: {
          bucket: 'test-bucket',
          key: 'test-key'
        }
      }
    }

    /** @type {any} */
    summaryLogsRepository = {
      findById: vi.fn().mockResolvedValue({
        version: 1,
        summaryLog
      }),
      update: vi.fn()
    }

    validateSummaryLog = createSummaryLogsValidator({
      logger,
      summaryLogsRepository: /** @type {any} */ (summaryLogsRepository),
      organisationReadRepository: /** @type {any} */ (
        organisationReadRepository
      ),
      summaryLogRowStatesRepository,
      ledgerRepository,
      reportsService: createReportsService(createInMemoryReportsRepository()()),
      summaryLogExtractor
    })
  })

  afterEach(() => {
    mockRecordStatusTransition.mockClear()
    mockRecordValidationDuration.mockClear()
    mockRecordValidationIssues.mockClear()
    mockRecordRowOutcome.mockClear()
    vi.resetAllMocks()
  })

  it('reads the summary log at the version it is given', async () => {
    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.findById).toHaveBeenCalledWith(
      summaryLogId,
      QUEUED_VERSION
    )
  })

  it('should throw PermanentError when the summary log has no createdAt', async () => {
    delete summaryLog.createdAt

    const result = await validateSummaryLog(summaryLogId, QUEUED_VERSION).catch(
      (err) => err
    )

    expect(result).toBeInstanceOf(PermanentError)
    expect(result.message).toBe(
      'Summary log has no createdAt: summaryLogId=summary-log-123'
    )
    expect(summaryLogsRepository.update).not.toHaveBeenCalled()
  })

  it('should throw PermanentError when summary log is already validated (SQS retry after success)', async () => {
    // Simulate an SQS retry: the first validation attempt succeeded
    // (VALIDATING → VALIDATED) but the process died before acknowledging
    // the SQS message. On retry, the summary log is now VALIDATED.
    summaryLog.status = SUMMARY_LOG_STATUS.VALIDATED
    summaryLogsRepository.findById.mockResolvedValue({
      version: 2,
      summaryLog
    })

    const result = await validateSummaryLog(summaryLogId, QUEUED_VERSION).catch(
      (err) => err
    )

    expect(result).toBeInstanceOf(PermanentError)
    expect(summaryLogsRepository.update).not.toHaveBeenCalled()
  })

  it('should throw PermanentError when summary log is already invalid (SQS retry after success)', async () => {
    // Same scenario but the first attempt determined the log was invalid.
    summaryLog.status = SUMMARY_LOG_STATUS.INVALID
    summaryLogsRepository.findById.mockResolvedValue({
      version: 2,
      summaryLog
    })

    const result = await validateSummaryLog(summaryLogId, QUEUED_VERSION).catch(
      (err) => err
    )

    expect(result).toBeInstanceOf(PermanentError)
    expect(summaryLogsRepository.update).not.toHaveBeenCalled()
  })

  it('should log as expected when validation starts', async () => {
    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          'Summary log validation started: summaryLogId=summary-log-123, fileId=file-123, filename=test.xlsx',
        event: expect.objectContaining({
          category: 'server',
          action: 'start_success'
        })
      })
    )
  })

  it('should log as expected when extraction succeeds', async () => {
    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          'Extracted summary log file: summaryLogId=summary-log-123, fileId=file-123, filename=test.xlsx',
        event: expect.objectContaining({
          category: 'server',
          action: 'process_success'
        })
      })
    )
  })

  it('should update status as expected when validation succeeds', async () => {
    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.VALIDATED,
        validation: expect.objectContaining({
          issues: []
        })
      })
    )
  })

  it('should persist extracted meta when validation succeeds', async () => {
    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        meta: {
          REGISTRATION_NUMBER: 'REG12345',
          PROCESSING_TYPE: 'REPROCESSOR_INPUT',
          TEMPLATE_VERSION: 5,
          MATERIAL: 'Aluminium',
          ACCREDITATION_NUMBER: 'ACC12345'
        }
      })
    )
  })

  it('should persist ACCREDITATION_NUMBER from spreadsheet when present', async () => {
    givenRegistration({
      id: 'reg-123',
      registrationNumber: 'REG12345',
      wasteProcessingType: 'reprocessor',
      reprocessingType: 'input',
      material: 'aluminium',
      accreditation: {
        accreditationNumber: 'ACC12345',
        validFrom: '2026-01-01T00:00:00.000Z',
        validTo: '2026-12-31T23:59:59.999Z',
        statusHistory: [
          { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
          { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
        ]
      }
    })

    summaryLogExtractor.extract.mockResolvedValue(
      buildExtractedData({
        meta: { ACCREDITATION_NUMBER: { value: 'ACC12345' } }
      })
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        meta: {
          REGISTRATION_NUMBER: 'REG12345',
          PROCESSING_TYPE: 'REPROCESSOR_INPUT',
          TEMPLATE_VERSION: 5,
          MATERIAL: 'Aluminium',
          ACCREDITATION_NUMBER: 'ACC12345'
        }
      })
    )
  })

  it('should persist extracted meta even when meta business validation fails', async () => {
    summaryLogExtractor.extract.mockResolvedValue(
      buildExtractedData({
        meta: { REGISTRATION_NUMBER: { value: 'REG99999' } } // Wrong - fatal business error
      })
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.INVALID,
        meta: {
          REGISTRATION_NUMBER: 'REG99999',
          PROCESSING_TYPE: 'REPROCESSOR_INPUT',
          TEMPLATE_VERSION: 5,
          MATERIAL: 'Aluminium',
          ACCREDITATION_NUMBER: 'ACC12345'
        }
      })
    )
  })

  it('should update status as expected when extraction fails', async () => {
    summaryLogExtractor.extract.mockRejectedValue(
      new Error('Something went wrong while retrieving your file upload')
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION).catch((err) => err)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.INVALID,
        validation: expect.objectContaining({
          issues: [
            {
              severity: 'fatal',
              category: 'technical',
              message: 'Something went wrong while retrieving your file upload',
              code: 'VALIDATION_SYSTEM_ERROR'
            }
          ]
        })
      })
    )
  })

  it('validates against the accreditation holding the summary log number', async () => {
    summaryLog.accreditationNumber = 'ACC99999'
    served.registration.accreditations = {
      ...accreditationsFor({ year: '2025', approvedAt: '2025-01-01' }),
      ...accreditationsFor({
        accreditationNumber: 'ACC99999',
        year: '2026',
        approvedAt: '2026-01-01'
      })
    }
    serve()

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    const updateCall = summaryLogsRepository.update.mock.calls[0][2]
    expect(updateCall.validation.issues).toContainEqual(
      expect.objectContaining({
        code: VALIDATION_CODE.ACCREDITATION_MISMATCH,
        context: expect.objectContaining({
          expected: 'ACC99999',
          actual: 'ACC12345'
        })
      })
    )
  })

  it.each([
    {
      missing: 'organisation',
      organisation: null,
      message: 'Organisation with number 500123 not found'
    },
    {
      missing: 'registration',
      organisation: { organisationNumber: '500123', registrations: {} },
      message: 'Registration with number REG12345 not found'
    },
    {
      missing: 'accreditation',
      organisation: {
        organisationNumber: '500123',
        registrations: {
          REG12345: { wasteProcessingType: 'reprocessor', accreditations: {} }
        }
      },
      message: 'Accreditation with number ACC12345 for 2026 not found'
    }
  ])(
    'marks the summary log invalid when the read model does not serve its $missing',
    async ({ organisation, message }) => {
      organisationReadRepository.findByOrganisationNumberInYear.mockResolvedValue(
        organisation
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      expect(summaryLogsRepository.update).toHaveBeenCalledWith(
        'summary-log-123',
        1,
        expect.objectContaining({
          status: SUMMARY_LOG_STATUS.INVALID,
          validation: expect.objectContaining({
            issues: [
              {
                severity: 'fatal',
                category: 'technical',
                message,
                code: 'VALIDATION_SYSTEM_ERROR'
              }
            ]
          })
        })
      )
    }
  )

  it('marks the summary log invalid when it has no registration number, rather than matching a record with none', async () => {
    delete summaryLog.registrationNumber
    organisationReadRepository.findByOrganisationNumberInYear.mockResolvedValue(
      {
        organisationNumber: '500123',
        registrations: {
          undefined: {
            ...served.registration,
            accreditations: {
              2026: { status: { current: 'approved', timeline: [] } }
            }
          }
        }
      }
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.INVALID,
        validation: expect.objectContaining({
          issues: [
            {
              severity: 'fatal',
              category: 'technical',
              message: 'Summary log has no registration number',
              code: 'VALIDATION_SYSTEM_ERROR'
            }
          ]
        })
      })
    )
  })

  it('ignores rows dated before an approval part-way through the year', async () => {
    givenReadModelAccreditation({ year: '2026', approvedAt: '2026-03-01' })
    summaryLogExtractor.extract.mockResolvedValue(
      buildExtractedData({
        data: {
          RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
            rows: [
              buildReceivedLoadRow({
                ROW_ID: 10000,
                DATE_RECEIVED_FOR_REPROCESSING: '2026-02-15'
              }),
              buildReceivedLoadRow({
                ROW_ID: 10001,
                DATE_RECEIVED_FOR_REPROCESSING: '2026-03-15'
              })
            ]
          })
        }
      })
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    const { loads } = summaryLogsRepository.update.mock.calls[0][2]
    expect(loads.added.included.rowIds).toEqual(['10001'])
    expect(loads.added.excluded.rowIds).toEqual(['10000'])
  })

  it("checks an exporter's overseas sites against the read model's approval dates", async () => {
    givenRegistration({
      registrationNumber: 'REG12345',
      wasteProcessingType: 'exporter',
      material: 'paper',
      accreditation: {
        accreditationNumber: 'ACC12345',
        validFrom: '2026-01-01'
      }
    })
    givenReadModelAccreditation({
      wasteProcessingType: 'exporter',
      year: '2026',
      approvedAt: '2026-01-01',
      overseasSites: {
        100: {
          name: 'Site 100',
          country: 'Germany',
          status: 'approved',
          approvedOn: calendarDate('2026-03-01')
        }
      }
    })
    summaryLogExtractor.extract.mockResolvedValue(
      buildExtractedData({
        meta: buildMeta({
          PROCESSING_TYPE: { value: 'EXPORTER' },
          MATERIAL: { value: 'Paper_and_board' }
        }),
        data: {
          RECEIVED_LOADS_FOR_EXPORT: {
            location: { sheet: 'Received', row: 7, column: 'B' },
            headers: EXPORTER_RECEIVED_HEADERS,
            rows: [
              {
                rowNumber: 8,
                values: exporterReceivedRow(3000, '2026-02-01', '2026-01-01')
              },
              {
                rowNumber: 9,
                values: exporterReceivedRow(3001, '2026-04-01', '2026-01-01')
              }
            ]
          }
        }
      })
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    const { loadsByReportingPeriod } =
      summaryLogsRepository.update.mock.calls[0][2]
    const reasonsFor = (rowId) =>
      rowDetailsIn(loadsByReportingPeriod).find((row) => row.rowId === rowId)
        ?.exclusionReasons
    expect(reasonsFor('3000')).toEqual([CLASSIFICATION_REASON.ORS_NOT_APPROVED])
    expect(reasonsFor('3001')).toEqual([])
  })

  it('validates a registered-only summary log against no accreditation', async () => {
    summaryLog.accreditationNumber = null

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    const updateCall = summaryLogsRepository.update.mock.calls[0][2]
    expect(updateCall.validation.issues).toContainEqual(
      expect.objectContaining({
        code: VALIDATION_CODE.ACCREDITATION_UNEXPECTED
      })
    )
  })

  it('validates a summary log that holds numbers but no database ids', async () => {
    delete summaryLog.organisationId
    delete summaryLog.registrationId

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.VALIDATED
      })
    )
  })

  it('should update status as expected when waste registration number validation fails', async () => {
    summaryLogExtractor.extract.mockResolvedValue(
      buildExtractedData({
        meta: { REGISTRATION_NUMBER: { value: 'REG99999' } }
      })
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION).catch((err) => err)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.INVALID,
        validation: expect.objectContaining({
          issues: [
            {
              severity: 'fatal',
              category: 'business',
              message:
                "Summary log's registration number does not match this registration",
              code: 'REGISTRATION_MISMATCH',
              context: {
                location: { field: 'REGISTRATION_NUMBER' },
                expected: 'REG12345',
                actual: 'REG99999'
              }
            }
          ]
        })
      })
    )
  })

  it('should update status as expected when extraction causes an unexpected exception', async () => {
    summaryLogExtractor.extract.mockRejectedValue(new Error('S3 access denied'))

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.INVALID,
        validation: expect.objectContaining({
          issues: [
            {
              severity: 'fatal',
              category: 'technical',
              message: 'S3 access denied',
              code: 'VALIDATION_SYSTEM_ERROR'
            }
          ]
        })
      })
    )
  })

  it('should return SPREADSHEET_INVALID_ERROR code when spreadsheet validation fails with default code', async () => {
    const { SpreadsheetValidationError } =
      await import('#common/helpers/spreadsheet/spreadsheet-validation-error.js')
    summaryLogExtractor.extract.mockRejectedValue(
      new SpreadsheetValidationError("Missing required 'Cover' worksheet")
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.INVALID,
        validation: expect.objectContaining({
          issues: [
            {
              severity: 'fatal',
              category: 'technical',
              message: "Missing required 'Cover' worksheet",
              code: 'SPREADSHEET_INVALID_ERROR'
            }
          ]
        })
      })
    )
  })

  it('should use error code from SpreadsheetValidationError when provided', async () => {
    const { SpreadsheetValidationError } =
      await import('#common/helpers/spreadsheet/spreadsheet-validation-error.js')

    summaryLogExtractor.extract.mockRejectedValue(
      new SpreadsheetValidationError(
        'Duplicate metadata name: MATERIAL',
        VALIDATION_CODE.SPREADSHEET_MALFORMED_MARKERS
      )
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(summaryLogsRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.INVALID,
        validation: expect.objectContaining({
          issues: [
            {
              severity: 'fatal',
              category: 'technical',
              message: 'Duplicate metadata name: MATERIAL',
              code: 'SPREADSHEET_MALFORMED_MARKERS'
            }
          ]
        })
      })
    )
  })

  it('should log at error level when validation fails with a system error', async () => {
    summaryLogExtractor.extract.mockRejectedValue(new Error('S3 access denied'))

    await validateSummaryLog(summaryLogId, QUEUED_VERSION).catch((err) => err)

    expect(mockLoggerError).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          'Failed to validate summary log file: summaryLogId=summary-log-123, fileId=file-123, filename=test.xlsx',
        event: expect.objectContaining({
          category: 'server',
          action: 'process_failure'
        })
      })
    )
  })

  it('should log at warn level when validation fails with a spreadsheet error', async () => {
    const { SpreadsheetValidationError } =
      await import('#common/helpers/spreadsheet/spreadsheet-validation-error.js')
    summaryLogExtractor.extract.mockRejectedValue(
      new SpreadsheetValidationError("Missing required 'Cover' worksheet")
    )

    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          'Invalid summary log file: summaryLogId=summary-log-123, fileId=file-123, filename=test.xlsx',
        event: expect.objectContaining({
          category: 'server',
          action: 'process_failure'
        })
      })
    )
    expect(mockLoggerError).not.toHaveBeenCalled()
  })

  it('should log as expected once status updated', async () => {
    await validateSummaryLog(summaryLogId, QUEUED_VERSION)

    expect(mockLoggerInfo).toHaveBeenCalledWith(
      expect.objectContaining({
        message:
          'Summary log updated: summaryLogId=summary-log-123, fileId=file-123, filename=test.xlsx, status=validated',
        event: expect.objectContaining({
          category: 'server',
          action: 'process_success'
        })
      })
    )
  })

  it('should throw error if repository update fails during success handler without marking as invalid', async () => {
    /** @type {any} */
    const brokenRepository = {
      findById: vi.fn().mockResolvedValue({
        version: 1,
        summaryLog
      }),
      update: vi.fn().mockRejectedValue(new Error('Database error'))
    }

    const brokenValidate = createSummaryLogsValidator({
      logger,
      summaryLogsRepository: brokenRepository,
      organisationReadRepository: /** @type {any} */ (
        organisationReadRepository
      ),
      summaryLogRowStatesRepository,
      ledgerRepository,
      reportsService: createReportsService(createInMemoryReportsRepository()()),
      summaryLogExtractor
    })

    const result = await brokenValidate(summaryLogId, QUEUED_VERSION).catch(
      (err) => err
    )

    expect(result).toBeInstanceOf(Error)
    expect(result.message).toBe('Database error')

    expect(brokenRepository.update).toHaveBeenCalledTimes(1)
    expect(brokenRepository.update).toHaveBeenCalledWith(
      'summary-log-123',
      1,
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.VALIDATED,
        validation: expect.objectContaining({
          issues: []
        })
      })
    )
  })

  it('should throw database error if repository update fails when marking as invalid', async () => {
    const extractionError = new Error('S3 access denied')
    const databaseError = new Error('Database error')

    summaryLogExtractor.extract.mockRejectedValue(extractionError)
    summaryLogsRepository.update.mockRejectedValue(databaseError)

    const result = await validateSummaryLog(summaryLogId, QUEUED_VERSION).catch(
      (err) => err
    )

    expect(result).toBe(databaseError)
  })

  it('should throw and not persist when fetching periodic reports fails', async () => {
    const fetchError = new Error('Database connection lost')

    const validateWithBrokenReports = createSummaryLogsValidator({
      logger,
      summaryLogsRepository: /** @type {any} */ (summaryLogsRepository),
      organisationReadRepository: /** @type {any} */ (
        organisationReadRepository
      ),
      summaryLogRowStatesRepository,
      ledgerRepository,
      reportsService: /** @type {any} */ ({
        findPeriodicReport: vi.fn().mockRejectedValue(fetchError)
      }),
      summaryLogExtractor
    })

    const result = await validateWithBrokenReports(
      summaryLogId,
      QUEUED_VERSION
    ).catch((err) => err)

    // The reports lookup is core flow: a failure must fail validation (the
    // consumer's onFailure then marks the log validation_failed) rather than
    // persist a result with every load misclassified as open.
    expect(result).toBe(fetchError)
    expect(summaryLogsRepository.update).not.toHaveBeenCalled()
  })

  describe('Four-level validation hierarchy short-circuit behavior', () => {
    it('Level 1 fatal (meta syntax) stops Level 2 (meta business) from running', async () => {
      // Meta syntax error: missing TEMPLATE_VERSION
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: { TEMPLATE_VERSION: undefined } // Missing - fatal syntax error
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      // Should NOT fetch registration (Level 2 meta business validation skipped)
      expect(
        organisationReadRepository.findByOrganisationNumberInYear
      ).not.toHaveBeenCalled()

      // Should have meta syntax error only
      expect(summaryLogsRepository.update).toHaveBeenCalledWith(
        'summary-log-123',
        1,
        expect.objectContaining({
          status: SUMMARY_LOG_STATUS.INVALID,
          validation: expect.objectContaining({
            issues: expect.arrayContaining([
              expect.objectContaining({
                severity: 'fatal',
                category: 'technical',
                message: expect.stringContaining('TEMPLATE_VERSION')
              })
            ])
          })
        })
      )
    })

    it('Level 2 fatal (meta business) stops Level 3 (data syntax) from running', async () => {
      // Meta business error: registration mismatch
      // Data syntax error: invalid data table structure that should NOT be validated
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: { REGISTRATION_NUMBER: { value: 'REG99999' } }, // Wrong - fatal business error
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              headers: ['INVALID_HEADER'], // Should NOT be validated
              rows: [[123]]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Should only have meta business error, no data syntax errors
      expect(updateCall.validation.issues).toHaveLength(1)
      expect(updateCall.validation.issues[0]).toMatchObject({
        severity: 'fatal',
        category: 'business',
        message: expect.stringContaining('registration number')
      })

      // Verify no data syntax errors present
      const hasDataSyntaxErrors = updateCall.validation.issues.some(
        (issue) => issue.context?.location?.header !== undefined
      )
      expect(hasDataSyntaxErrors).toBe(false)
    })

    it('Level 1 and Level 2 pass, Level 3 (data syntax) runs and finds fatal errors', async () => {
      // Valid meta, but invalid data (row-level errors, fatal for REJECTED rows)
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: [
                buildReceivedLoadRow({
                  EWC_CODE: 'bad-code' // Fatal row error (REJECTED rows produce fatal severity)
                })
              ]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Should fetch registration (Level 2 ran)
      expect(
        organisationReadRepository.findByOrganisationNumberInYear
      ).toHaveBeenCalled()

      // Should have data syntax errors
      expect(updateCall.validation.issues.length).toBeGreaterThan(0)

      // Should be INVALID (EWC_CODE validation errors are fatal)
      expect(updateCall.status).toBe(SUMMARY_LOG_STATUS.INVALID)
    })

    it('Level 3 fatal (missing required header) stops Level 4 (transform/data business) from running', async () => {
      // Valid meta, but missing required header in data table (fatal)
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              headers: ['ROW_ID'], // Missing required headers - fatal
              rows: [[10001]]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Should be INVALID (missing required header is fatal)
      expect(updateCall.status).toBe(SUMMARY_LOG_STATUS.INVALID)

      // Should have fatal error about missing header
      expect(updateCall.validation.issues).toContainEqual(
        expect.objectContaining({
          severity: 'fatal',
          code: 'HEADER_REQUIRED'
        })
      )
    })
  })

  describe('Load classification', () => {
    it('stores loads with rowIds when validation passes with data rows', async () => {
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: [
                buildReceivedLoadRow(), // Valid row (ROW_ID: 10000) - included
                buildReceivedLoadRow({
                  ROW_ID: 10001, // Valid ROW_ID
                  EWC_CODE: null // Missing required field - excluded from waste balance
                })
              ]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Note: ROW_ID is normalised to a string row identity by the transform
      // Row 10001 is excluded because EWC_CODE is missing (classifyForWasteBalance)
      expect(updateCall.loads).toEqual({
        added: {
          valid: { count: 1, rowIds: ['10000'] },
          invalid: { count: 1, rowIds: ['10001'] },
          included: { count: 1, rowIds: ['10000'] },
          excluded: { count: 1, rowIds: ['10001'] }
        },
        unchanged: createEmptyLoadValidity(),
        adjusted: createEmptyLoadValidity()
      })
    })

    it('does not store loads when validation fails with fatal error', async () => {
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: { REGISTRATION_NUMBER: { value: 'REG99999' } } // Wrong - fatal error
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      expect(updateCall.loads).toBeUndefined()
      expect(updateCall.status).toBe(SUMMARY_LOG_STATUS.INVALID)
    })

    it('sets IGNORED outcome for Reprocessor Input loads with dates outside accreditation range', async () => {
      // Mock registration with 2025 date range
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'input',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'REPROCESSOR_INPUT' } }),
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: [
                buildReceivedLoadRow({
                  ROW_ID: 10000,
                  DATE_RECEIVED_FOR_REPROCESSING: '2026-06-01' // In range
                }),
                buildReceivedLoadRow({
                  ROW_ID: 10001,
                  DATE_RECEIVED_FOR_REPROCESSING: '2025-12-31' // Out of range
                })
              ]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Row 10001 is IGNORED (outside accreditation range) and counted as excluded
      expect(updateCall.loads.added.valid.count).toBe(1)
      expect(updateCall.loads.added.valid.rowIds).toEqual(['10000'])
      expect(updateCall.loads.added.included.rowIds).toEqual(['10000'])

      expect(updateCall.loads.added.invalid.count).toBe(0)
      expect(updateCall.loads.added.excluded.count).toBe(1)
      expect(updateCall.loads.added.excluded.rowIds).toEqual(['10001'])
    })

    it('counts non-waste-balance table rows in valid/invalid but not included/excluded (REPROCESSED_LOADS in REPROCESSOR_INPUT)', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'input',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const reprocessedHeaders = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'PRODUCT_DESCRIPTION',
        'END_OF_WASTE_STANDARDS',
        'PRODUCT_TONNAGE',
        'WEIGHBRIDGE_TICKET_NUMBER',
        'HAULIER_NAME',
        'HAULIER_VEHICLE_REGISTRATION_NUMBER',
        'CUSTOMER_NAME',
        'CUSTOMER_INVOICE_REFERENCE'
      ]

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'REPROCESSOR_INPUT' } }),
          data: {
            REPROCESSED_LOADS: {
              location: { sheet: 'Reprocessed', row: 7, column: 'B' },
              headers: reprocessedHeaders,
              rows: [
                {
                  rowNumber: 8,
                  values: [4000, '2026-06-01', '', '', 10, '', '', '', '', ''] // In range
                },
                {
                  rowNumber: 9,
                  values: [4001, '2025-12-31', '', '', 20, '', '', '', '', ''] // Out of range
                }
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Non-WB rows count in valid/invalid (syntax validation applies to all tables)
      expect(updateCall.loads.added.valid.count).toBe(2)
      // Non-WB rows do NOT count in included/excluded
      expect(updateCall.loads.added.included.count).toBe(0)
      expect(updateCall.loads.added.excluded.count).toBe(0)
    })

    it('sets IGNORED outcome for SENT_ON_LOADS with dates outside accreditation range', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'input',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const sentOnHeaders = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON',
        'FINAL_DESTINATION_FACILITY_TYPE',
        'FINAL_DESTINATION_NAME',
        'FINAL_DESTINATION_ADDRESS',
        'FINAL_DESTINATION_POSTCODE',
        'FINAL_DESTINATION_EMAIL',
        'FINAL_DESTINATION_PHONE',
        'YOUR_REFERENCE',
        'DESCRIPTION_WASTE',
        'EWC_CODE',
        'WEIGHBRIDGE_TICKET'
      ]

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'REPROCESSOR_INPUT' } }),
          data: {
            SENT_ON_LOADS: {
              location: { sheet: 'Sent on', row: 7, column: 'B' },
              headers: sentOnHeaders,
              rows: [
                {
                  rowNumber: 8,
                  values: [
                    5000,
                    '2026-06-01',
                    10,
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '03 03 08',
                    ''
                  ] // In range
                },
                {
                  rowNumber: 9,
                  values: [
                    5001,
                    '2025-12-31',
                    20,
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '03 03 08',
                    ''
                  ] // Out of range
                }
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      expect(updateCall.loads.added.valid.count).toBe(1)
      expect(updateCall.loads.added.valid.rowIds).toEqual(['5000'])
    })

    it('sets IGNORED outcome for EXPORTER loads with dates outside accreditation range', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'exporter',
        material: 'paper',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({
            PROCESSING_TYPE: { value: 'EXPORTER' },
            MATERIAL: { value: 'Paper_and_board' }
          }),
          data: {
            RECEIVED_LOADS_FOR_EXPORT: {
              location: { sheet: 'Received', row: 7, column: 'B' },
              headers: EXPORTER_RECEIVED_HEADERS,
              rows: [
                {
                  rowNumber: 8,
                  values: exporterReceivedRow(3000, '2026-06-01')
                },
                {
                  rowNumber: 9,
                  values: exporterReceivedRow(3001, '2025-12-31')
                },
                {
                  rowNumber: 10,
                  values: exporterReceivedRow(3002, '', '2025-12-31')
                } // Fallback to DATE_RECEIVED_FOR_EXPORT
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      expect(updateCall.loads.added.valid.count).toBe(1)
      expect(updateCall.loads.added.valid.rowIds).toEqual(['3000'])
    })

    it('counts non-waste-balance table rows in valid/invalid but not included/excluded (SENT_ON_LOADS in EXPORTER)', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'exporter',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const headers = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON',
        'FINAL_DESTINATION_FACILITY_TYPE',
        'FINAL_DESTINATION_NAME',
        'FINAL_DESTINATION_ADDRESS',
        'FINAL_DESTINATION_POSTCODE',
        'FINAL_DESTINATION_EMAIL',
        'FINAL_DESTINATION_PHONE',
        'YOUR_REFERENCE',
        'DESCRIPTION_WASTE',
        'EWC_CODE',
        'WEIGHBRIDGE_TICKET'
      ]
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({
            PROCESSING_TYPE: { value: 'EXPORTER' },
            MATERIAL: { value: 'Aluminium' }
          }),
          data: {
            SENT_ON_LOADS: {
              location: { sheet: 'Sent on', row: 7, column: 'B' },
              headers,
              rows: [
                {
                  rowNumber: 8,
                  values: [
                    4200,
                    '2025-12-31',
                    10,
                    'Other',
                    'Other Name',
                    'Address',
                    'SW1A 1AA',
                    'test@test.com',
                    '01234567890',
                    'REF',
                    'Aluminium',
                    '03 03 08',
                    'WT123'
                  ]
                }
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Non-WB rows count in valid/invalid (syntax validation applies to all tables)
      expect(updateCall.loads.added.valid.count).toBe(1)
      // Non-WB rows do NOT count in included/excluded
      expect(updateCall.loads.added.included.count).toBe(0)
      expect(updateCall.loads.added.excluded.count).toBe(0)
    })

    it('counts non-waste-balance table rows in valid/invalid but not included/excluded (RECEIVED_LOADS_FOR_REPROCESSING in REPROCESSOR_OUTPUT)', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'output',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'REPROCESSOR_OUTPUT' } }),
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: [
                buildReceivedLoadRow({
                  ROW_ID: 20000,
                  DATE_RECEIVED_FOR_REPROCESSING: '2026-06-01' // In range
                }),
                buildReceivedLoadRow({
                  ROW_ID: 20001,
                  DATE_RECEIVED_FOR_REPROCESSING: '2025-12-31' // Out of range
                })
              ]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Non-WB rows count in valid/invalid (syntax validation applies to all tables)
      expect(updateCall.loads.added.valid.count).toBe(2)
      // Non-WB rows do NOT count in included/excluded
      expect(updateCall.loads.added.included.count).toBe(0)
      expect(updateCall.loads.added.excluded.count).toBe(0)
    })

    it('sets IGNORED outcome for REPROCESSED_LOADS in Reprocessor Output with dates outside accreditation range', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'output',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const reprocessedHeaders = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'PRODUCT_TONNAGE',
        'UK_PACKAGING_WEIGHT_PERCENTAGE',
        'PRODUCT_UK_PACKAGING_WEIGHT_PROPORTION',
        'ADD_PRODUCT_WEIGHT',
        'PRODUCT_DESCRIPTION',
        'END_OF_WASTE_STANDARDS',
        'WEIGHBRIDGE_TICKET_NUMBER',
        'HAULIER_NAME',
        'HAULIER_VEHICLE_REGISTRATION_NUMBER',
        'CUSTOMER_NAME',
        'CUSTOMER_INVOICE_REFERENCE'
      ]

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'REPROCESSOR_OUTPUT' } }),
          data: {
            REPROCESSED_LOADS: {
              location: { sheet: 'Reprocessed', row: 7, column: 'B' },
              headers: reprocessedHeaders,
              rows: [
                {
                  rowNumber: 8,
                  values: [
                    3000,
                    '2026-06-01',
                    10,
                    0.5,
                    5,
                    'No',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    ''
                  ] // In range
                },
                {
                  rowNumber: 9,
                  values: [
                    3001,
                    '2025-12-31',
                    20,
                    0.5,
                    10,
                    'No',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    ''
                  ] // Out of range
                }
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      expect(updateCall.loads.added.valid.count).toBe(1)
      expect(updateCall.loads.added.valid.rowIds).toEqual(['3000'])
    })

    it('counts non-waste-balance table rows in valid/invalid but not included/excluded (SENT_ON_LOADS in REPROCESSOR_OUTPUT)', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'output',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const sentOnHeaders = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON',
        'FINAL_DESTINATION_FACILITY_TYPE',
        'FINAL_DESTINATION_NAME',
        'FINAL_DESTINATION_ADDRESS',
        'FINAL_DESTINATION_POSTCODE',
        'FINAL_DESTINATION_EMAIL',
        'FINAL_DESTINATION_PHONE',
        'YOUR_REFERENCE',
        'DESCRIPTION_WASTE',
        'EWC_CODE',
        'WEIGHBRIDGE_TICKET'
      ]

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'REPROCESSOR_OUTPUT' } }),
          data: {
            SENT_ON_LOADS: {
              location: { sheet: 'Sent on', row: 7, column: 'B' },
              headers: sentOnHeaders,
              rows: [
                {
                  rowNumber: 8,
                  values: [
                    5000,
                    '2026-06-01',
                    10,
                    'Other',
                    'Other Name',
                    'Address',
                    'SW1A 1AA',
                    'test@test.com',
                    '01234567890',
                    'REF',
                    'Desc',
                    '',
                    ''
                  ] // In range
                },
                {
                  rowNumber: 9,
                  values: [
                    5001,
                    '2025-12-31',
                    20,
                    'Other',
                    'Other Name',
                    'Address',
                    'SW1A 1AA',
                    'test@test.com',
                    '01234567890',
                    'REF',
                    'Desc',
                    '',
                    ''
                  ] // Out of range
                }
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      // Non-WB rows count in valid/invalid (syntax validation applies to all tables)
      expect(updateCall.loads.added.valid.count).toBe(2)
      // Non-WB rows do NOT count in included/excluded
      expect(updateCall.loads.added.included.count).toBe(0)
      expect(updateCall.loads.added.excluded.count).toBe(0)
    })

    it('sets IGNORED outcome for SENT_ON_LOADS in Reprocessor Input', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'input',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const headers = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON',
        'FINAL_DESTINATION_FACILITY_TYPE',
        'FINAL_DESTINATION_NAME',
        'FINAL_DESTINATION_ADDRESS',
        'FINAL_DESTINATION_POSTCODE',
        'FINAL_DESTINATION_EMAIL',
        'FINAL_DESTINATION_PHONE',
        'YOUR_REFERENCE',
        'DESCRIPTION_WASTE',
        'EWC_CODE',
        'WEIGHBRIDGE_TICKET'
      ]

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ MATERIAL: { value: 'Aluminium' } }),
          data: {
            SENT_ON_LOADS: {
              location: { sheet: 'Sent on', row: 7, column: 'B' },
              headers,
              rows: [
                {
                  rowNumber: 8,
                  values: [
                    6000,
                    '2025-12-31',
                    10,
                    'Other',
                    'Other Name',
                    'Address',
                    'SW1A 1AA',
                    'test@test.com',
                    '01234567890',
                    'REF',
                    'Desc',
                    '03 03 08',
                    'WT123'
                  ]
                }
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]
      expect(updateCall.loads.added.valid.count).toBe(0)
    })

    it('does not set IGNORED outcome when no date field is found', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'input',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const headers = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON',
        'FINAL_DESTINATION_FACILITY_TYPE',
        'FINAL_DESTINATION_NAME',
        'FINAL_DESTINATION_ADDRESS',
        'FINAL_DESTINATION_POSTCODE',
        'FINAL_DESTINATION_EMAIL',
        'FINAL_DESTINATION_PHONE',
        'YOUR_REFERENCE',
        'DESCRIPTION_WASTE',
        'EWC_CODE',
        'WEIGHBRIDGE_TICKET'
      ]

      const buildRow = (rowId) =>
        headers.map((h) => {
          if (h === 'ROW_ID') {
            return rowId
          }
          if (h === 'TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON') {
            return 10
          }
          if (h === 'EWC_CODE') {
            return '03 03 08'
          }
          if (h === 'DESCRIPTION_WASTE') {
            return 'Aluminium - other'
          }
          return ''
        })

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ MATERIAL: { value: 'Aluminium' } }),
          data: {
            SENT_ON_LOADS: {
              location: { sheet: 'Sent on', row: 7, column: 'B' },
              headers,
              rows: [{ rowNumber: 8, values: buildRow(5000) }]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      expect(updateCall.loads.added.invalid.count).toBe(1)
      expect(updateCall.loads.added.invalid.rowIds).toEqual(['5000'])
    })

    it('completes validation for REPROCESSOR_OUTPUT when date field is empty', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'output',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'REPROCESSOR_OUTPUT' } }),
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: [
                buildReceivedLoadRow({
                  ROW_ID: 20000,
                  DATE_RECEIVED_FOR_REPROCESSING: ''
                })
              ]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)
      expect(summaryLogsRepository.update).toHaveBeenCalled()
    })

    it('completes validation for EXPORTER sent-on loads when date field is empty', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'exporter',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const headers = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'TONNAGE_OF_UK_PACKAGING_WASTE_SENT_ON',
        'FINAL_DESTINATION_FACILITY_TYPE',
        'FINAL_DESTINATION_NAME',
        'FINAL_DESTINATION_ADDRESS',
        'FINAL_DESTINATION_POSTCODE',
        'FINAL_DESTINATION_EMAIL',
        'FINAL_DESTINATION_PHONE',
        'YOUR_REFERENCE',
        'DESCRIPTION_WASTE',
        'EWC_CODE',
        'WEIGHBRIDGE_TICKET'
      ]

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'EXPORTER' } }),
          data: {
            SENT_ON_LOADS: {
              location: { sheet: 'Sent on', row: 7, column: 'B' },
              headers,
              rows: [
                {
                  rowNumber: 8,
                  values: [
                    4200,
                    '',
                    10,
                    'Other',
                    'Other Name',
                    'Address',
                    'SW1A 1AA',
                    'test@test.com',
                    '01234567890',
                    'REF',
                    'Aluminium',
                    '03 03 08',
                    'WT123'
                  ]
                }
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)
      expect(summaryLogsRepository.update).toHaveBeenCalled()
    })
  })

  describe('metrics', () => {
    it('should record VALIDATED status transition metric when validation succeeds', async () => {
      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      expect(mockRecordStatusTransition).toHaveBeenCalledWith({
        status: SUMMARY_LOG_STATUS.VALIDATED,
        processingType: 'REPROCESSOR_INPUT'
      })
    })

    it('should record INVALID status transition metric when validation fails', async () => {
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: { REGISTRATION_NUMBER: { value: 'REG99999' } } // Wrong - fatal business error
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      expect(mockRecordStatusTransition).toHaveBeenCalledWith({
        status: SUMMARY_LOG_STATUS.INVALID,
        processingType: 'REPROCESSOR_INPUT'
      })
    })

    it('should record validation duration metric', async () => {
      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      expect(mockRecordValidationDuration).toHaveBeenCalledWith(
        { processingType: 'REPROCESSOR_INPUT' },
        expect.any(Number)
      )
    })

    it('should not record row outcome metrics for non-waste-balance table rows', async () => {
      givenRegistration({
        id: 'reg-123',
        registrationNumber: 'REG12345',
        validFrom: '2026-01-01',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'input',
        material: 'aluminium',
        accreditation: {
          accreditationNumber: 'ACC12345',
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          statusHistory: [
            { status: 'created', updatedAt: '2025-12-01T00:00:00.000Z' },
            { status: 'approved', updatedAt: '2025-12-15T00:00:00.000Z' }
          ]
        }
      })

      const reprocessedHeaders = [
        'ROW_ID',
        'DATE_LOAD_LEFT_SITE',
        'PRODUCT_DESCRIPTION',
        'END_OF_WASTE_STANDARDS',
        'PRODUCT_TONNAGE',
        'WEIGHBRIDGE_TICKET_NUMBER',
        'HAULIER_NAME',
        'HAULIER_VEHICLE_REGISTRATION_NUMBER',
        'CUSTOMER_NAME',
        'CUSTOMER_INVOICE_REFERENCE'
      ]

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          meta: buildMeta({ PROCESSING_TYPE: { value: 'REPROCESSOR_INPUT' } }),
          data: {
            REPROCESSED_LOADS: {
              location: { sheet: 'Reprocessed', row: 7, column: 'B' },
              headers: reprocessedHeaders,
              rows: [
                {
                  rowNumber: 8,
                  values: [4000, '2026-06-01', '', '', 10, '', '', '', '', '']
                }
              ]
            }
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      // Non-waste-balance table rows should not generate row outcome metrics
      expect(mockRecordRowOutcome).not.toHaveBeenCalled()
    })
  })

  describe('Validation issues truncation', () => {
    it('truncates issues to MAX_VALIDATION_ISSUES and records counts pre-cap', async () => {
      const issueCount = MAX_VALIDATION_ISSUES + 50
      const rows = Array.from({ length: issueCount }, (_, i) =>
        buildReceivedLoadRow({
          ROW_ID: 10000 + i,
          EWC_CODE: 'bad-code' // Each row produces at least one fatal issue
        })
      )

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({ rows })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      expect(updateCall.validation.issues).toHaveLength(MAX_VALIDATION_ISSUES)
      expect(updateCall.validation.counts.total).toBeGreaterThan(
        MAX_VALIDATION_ISSUES
      )
    })

    it('truncates long actual values in issues before saving', async () => {
      const longValue = 'x'.repeat(MAX_ACTUAL_LENGTH + 100)

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: [
                buildReceivedLoadRow({
                  EWC_CODE: longValue
                })
              ]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]
      const issueWithActual = updateCall.validation.issues.find(
        (i) =>
          typeof i.context?.actual === 'string' && i.context.actual.length > 1
      )

      expect(issueWithActual.context.actual).toHaveLength(MAX_ACTUAL_LENGTH + 1)
      expect(issueWithActual.context.actual).toMatch(/…$/)
    })

    it('does not truncate short actual values', async () => {
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: [
                buildReceivedLoadRow({
                  EWC_CODE: 'bad-code'
                })
              ]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]
      const issueWithActual = updateCall.validation.issues.find(
        (i) => i.context?.actual === 'bad-code'
      )

      expect(issueWithActual.context.actual).toBe('bad-code')
    })

    it('always includes counts.total matching actual issue count', async () => {
      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: [
                buildReceivedLoadRow({
                  EWC_CODE: 'bad-code'
                })
              ]
            })
          }
        })
      )

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]

      expect(updateCall.validation.counts.total).toBe(
        updateCall.validation.issues.length
      )
    })

    it('preserves fatal issues when truncating past MAX_VALIDATION_ISSUES', async () => {
      // Create 10 rows with only ROW_ID filled — each produces ~13
      // error-level FIELD_REQUIRED issues (one per missing waste balance
      // field), for a total well over MAX_VALIDATION_ISSUES.
      const excludedRows = Array.from({ length: 10 }, (_, i) => ({
        ROW_ID: 10000 + i,
        DATE_RECEIVED_FOR_REPROCESSING: null,
        EWC_CODE: null,
        DESCRIPTION_WASTE: null,
        WERE_PRN_OR_PERN_ISSUED_ON_THIS_WASTE: null,
        GROSS_WEIGHT: null,
        TARE_WEIGHT: null,
        PALLET_WEIGHT: null,
        NET_WEIGHT: null,
        BAILING_WIRE_PROTOCOL: null,
        HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: null,
        WEIGHT_OF_NON_TARGET_MATERIALS: null,
        RECYCLABLE_PROPORTION_PERCENTAGE: null,
        TONNAGE_RECEIVED_FOR_RECYCLING: null,
        SUPPLIER_NAME: null,
        SUPPLIER_ADDRESS: null,
        SUPPLIER_POSTCODE: null,
        SUPPLIER_EMAIL: null,
        SUPPLIER_PHONE_NUMBER: null,
        ACTIVITIES_CARRIED_OUT_BY_SUPPLIER: null,
        YOUR_REFERENCE: null,
        WEIGHBRIDGE_TICKET: null,
        CARRIER_NAME: null,
        CBD_REG_NUMBER: null,
        CARRIER_VEHICLE_REGISTRATION_NUMBER: null
      }))

      summaryLogExtractor.extract.mockResolvedValue(
        buildExtractedData({
          data: {
            RECEIVED_LOADS_FOR_REPROCESSING: buildReceivedLoadsTable({
              rows: excludedRows
            })
          }
        })
      )

      // A previously submitted row whose ROW_ID is NOT in the current upload
      // triggers a fatal SEQUENTIAL_ROW_REMOVED error during data-business
      // validation — appended AFTER the 130+ non-fatal data-syntax issues.
      await seedSubmittedSummaryLog({
        ledgerId: FIXTURE_LEDGER,
        summaryLogId: 'previous-summary-log',
        number: 1,
        rows: [{ rowId: '99999' }],
        summaryLogRowStatesRepository,
        laggingStores,
        ledgerRepository
      })

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const updateCall = summaryLogsRepository.update.mock.calls[0][2]
      const { issues, counts } = updateCall.validation

      // The fatal issue must survive truncation
      const fatalIssues = issues.filter((i) => i.severity === 'fatal')
      expect(fatalIssues).toHaveLength(1)
      expect(fatalIssues[0].code).toBe('SEQUENTIAL_ROW_REMOVED')

      // Total stored issues are capped
      expect(issues.length).toBeLessThanOrEqual(MAX_VALIDATION_ISSUES)

      // counts.total reflects the real pre-cap count
      expect(counts.total).toBeGreaterThan(MAX_VALIDATION_ISSUES)

      // Status should be invalid (the fatal was detected pre-cap)
      expect(updateCall.status).toBe(SUMMARY_LOG_STATUS.INVALID)
    })
  })

  describe('row continuity across submitted summary logs', () => {
    const sequentialRowRemovedFatal = () => {
      const updateCall = summaryLogsRepository.update.mock.calls[0][2]
      return updateCall.validation.issues.find(
        (issue) => issue.code === 'SEQUENTIAL_ROW_REMOVED'
      )
    }

    it('rejects an upload that drops a row the latest submission carried, naming that submission', async () => {
      await seedSubmittedSummaryLog({
        ledgerId: FIXTURE_LEDGER,
        summaryLogId: 'previous-log',
        number: 1,
        rows: [{ rowId: 'A' }],
        summaryLogRowStatesRepository,
        laggingStores,
        ledgerRepository
      })

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const fatal = sequentialRowRemovedFatal()
      expect(fatal).toBeDefined()
      expect(fatal.context.location.rowId).toBe('A')
      expect(fatal.context.previousSummaryLog.id).toBe('previous-log')
    })

    it('resolves the previous submission on the accreditation the summary log was uploaded against', async () => {
      summaryLog.accreditationNumber = 'ACC-1'
      givenRegistration({
        registrationNumber: 'REG12345',
        wasteProcessingType: 'reprocessor',
        reprocessingType: 'input',
        material: 'aluminium',
        accreditation: { accreditationNumber: 'ACC-1', validFrom: '2026-01-01' }
      })
      summaryLogExtractor.extract.mockResolvedValue({
        meta: buildMeta({ ACCREDITATION_NUMBER: { value: 'ACC-1' } }),
        data: {}
      })

      await seedSubmittedSummaryLog({
        ledgerId: {
          ...FIXTURE_LEDGER,
          accreditationNumber: toAccreditationNumber('ACC-1')
        },
        summaryLogId: 'previous-log',
        number: 1,
        rows: [{ rowId: 'A' }],
        summaryLogRowStatesRepository,
        laggingStores,
        ledgerRepository
      })

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const fatal = sequentialRowRemovedFatal()
      expect(fatal).toBeDefined()
      expect(fatal.context.previousSummaryLog.id).toBe('previous-log')
    })

    it('names the latest submission, not the one that first wrote the row', async () => {
      const ledgerId = FIXTURE_LEDGER
      await seedSubmittedSummaryLog({
        ledgerId,
        summaryLogId: 'log-1',
        number: 1,
        rows: [{ rowId: 'A' }],
        summaryLogRowStatesRepository,
        laggingStores,
        ledgerRepository
      })
      await seedSubmittedSummaryLog({
        ledgerId,
        summaryLogId: 'log-2',
        number: 2,
        rows: [{ rowId: 'A' }],
        summaryLogRowStatesRepository,
        laggingStores,
        ledgerRepository
      })

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      const fatal = sequentialRowRemovedFatal()
      expect(fatal).toBeDefined()
      expect(fatal.context.previousSummaryLog.id).toBe('log-2')
    })

    it('accepts an upload that leaves out rows submitted for the year before', async () => {
      await seedSubmittedSummaryLog({
        ledgerId: { ...FIXTURE_LEDGER, year: toYear(FIXTURE_LEDGER.year - 1) },
        summaryLogId: 'previous-year-log',
        number: 1,
        rows: [{ rowId: 'A' }],
        summaryLogRowStatesRepository,
        laggingStores,
        ledgerRepository
      })

      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      expect(sequentialRowRemovedFatal()).toBeUndefined()
      const updateCall = summaryLogsRepository.update.mock.calls[0][2]
      expect(updateCall.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    })

    it('accepts an upload when the registration has never submitted', async () => {
      await validateSummaryLog(summaryLogId, QUEUED_VERSION)

      expect(sequentialRowRemovedFatal()).toBeUndefined()
      const updateCall = summaryLogsRepository.update.mock.calls[0][2]
      expect(updateCall.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    })
  })
})
