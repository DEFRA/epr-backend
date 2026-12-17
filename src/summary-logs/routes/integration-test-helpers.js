import { calendarDate } from '#common/helpers/date-formatter.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { createInMemoryUploadsRepository } from '#adapters/repositories/uploads/inmemory.js'
import { createInMemorySummaryLogExtractor } from '#summary-logs/application/extractor-inmemory.js'
import { createSummaryLogsValidator } from '#summary-logs/application/validate.js'
import { submitSummaryLog } from '#summary-logs/application/submit.js'
import {
  nextYear,
  previousYear,
  toYear,
  utcYearOf
} from '#common/helpers/dates/year.js'
import {
  SUMMARY_LOG_STATUS,
  UPLOAD_STATUS
} from '#summary-logs/domain/status.js'
import { REGULATOR } from '#domain/organisations/model.js'
import { PROCESSING_TYPES } from '#summary-logs/domain/meta-fields.js'
import { getTemplate } from '#summary-logs/domain/table-schemas/index.js'
import { DEFAULT_TEMPLATE_YEAR } from '#summary-logs/domain/template-year.js'
import {
  buildAccreditation,
  buildRegistration,
  createOrganisationBuilders
} from '#repositories/organisations/contract/test-data.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createInMemorySummaryLogsRepository } from '#summary-logs/test-support.js'
import { createWasteBalanceService } from '#waste-balances/application/waste-balance-service.js'
import { createInMemoryLedgerRepository } from '#waste-balances/test-support.js'
import { createInMemorySummaryLogRowStatesRepository } from '#waste-records/test-support.js'
import { createInMemoryPackagingRecyclingNotesRepository } from '#packaging-recycling-notes/test-support.js'
import {
  createInMemoryReportsRepository,
  reportKeyOf
} from '#reports/test-support.js'
import {
  createReportForPeriod,
  createReportsService
} from '#reports/application/report-service.js'
import { cadenceAccreditationFor } from '#reports/domain/cadence.js'
import { generateAllPeriodsForYear } from '#reports/domain/generate-reporting-periods.js'
import {
  REPORT_STATUS,
  REPORT_STATUS_SLOT
} from '#reports/domain/report-status.js'
import { createOnSummaryLogUploaded } from '#reports/application/summary-log-events.js'
import { createInMemorySystemLogsRepository } from '#system-logs/test-support.js'

import { uploadCompletedPath } from './natural-key-paths.js'
import { keepTheClockIn } from './clock-test-helpers.js'
import { createTestServer } from '#test/create-test-server.js'
import {
  createInMemoryOrganisationReadRepository,
  accreditationsByYear,
  buildReadAccreditation,
  buildReadExporterAccreditation,
  buildReadExporterRegistration,
  buildReadOrganisation as buildServedOrganisation,
  buildReadReprocessorRegistration,
  withStandingThrough
} from '#organisation-read-model/test-support.js'
import { createMockLogger } from '#test/mock-logger.js'
import { assertPresent, partialMock } from '#test/type-helpers.js'
import { signedCallback } from '#test/upload-callback.js'

import { asOperator, asServiceMaintainer } from '#test/inject-auth.js'
import { buildCreditedTonnageReport } from '#waste-balances/application/credited-tonnage-report.js'
import { StatusCodes } from 'http-status-codes'
import { ObjectId } from 'mongodb'
import assert from 'node:assert/strict'
import { expect, onTestFinished, vi } from 'vitest'
import { config } from '#root/config.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'

const { buildReadOrganisation } = createOrganisationBuilders()

const TEST_ACCREDITATION_NUMBER = toAccreditationNumber('ACC-123')

/** @import { TestServer } from '#test/create-test-server.js' */
/** @import { Year } from '#common/helpers/dates/year.js' */
/** @import { LaggingStores } from '#common/helpers/lagging-store.js' */
/** @import { StatusHistoryEntryOf } from '#domain/organisations/accreditation.js' */
/** @import { AppliedForMaterial, Material, StoredRegistrationStatus, ReprocessingType } from '#domain/organisations/model.js' */

export { asOperator } from '#test/inject-auth.js'

/** @import { WasteBalanceLedgerId } from '#waste-balances/repository/ledger-schema.js' */
/** @import { SummaryLogId } from '#summary-logs/domain/ids.js' */
/** @import { SummaryLogsCommandExecutor } from '#summary-logs/domain/worker/port.js' */
/** @import { SummaryLogVersion } from '#summary-logs/repository/port.js' */

/**
 * The environment's ledger id.
 *
 * @param {WasteBalanceLedgerId} env
 * @returns {WasteBalanceLedgerId}
 */
export const ledgerIdOf = ({
  organisationNumber,
  registrationNumber,
  accreditationNumber,
  year
}) => ({
  organisationNumber,
  registrationNumber,
  accreditationNumber,
  year
})

/**
 * Reads an accreditation's waste balance from the environment's service, once
 * every write so far has settled, and asserts it is present, so callers can
 * read its fields without a null guard at every assertion site. The ledger id
 * is taken entirely from the environment.
 *
 * @param {WasteBalanceLedgerId & { wasteBalanceService: ReturnType<typeof createWasteBalanceService>, server: { laggingStores: LaggingStores } }} env
 */
export const getWasteBalance = async (env) => {
  await env.server.laggingStores.settled()
  const balance = await env.wasteBalanceService.currentBalance(ledgerIdOf(env))
  assert(balance)
  return balance
}

/** @typedef {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} WasteBalanceIntegrationEnvironment */

/**
 * @param {WasteBalanceIntegrationEnvironment} env
 * @param {Year} [year]
 */
export const exportedWasteRecords = async (env, year = env.year) => {
  await env.server.laggingStores.timePassesBetweenRequests()
  const response = await env.server.inject({
    method: 'GET',
    url: `/organisations/${env.organisationNumber}/registrations/${env.registrationNumber}/waste-records/export.csv?year=${year}`,
    ...asServiceMaintainer()
  })
  expect(response.statusCode).toBe(StatusCodes.OK)
  const [header, ...rows] = response.payload
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split(','))
  return { header, rows }
}

/**
 * The credited tonnage report's rows that credit anything, so a test is not
 * tied to how many zero-filled months the report spans.
 *
 * @param {WasteBalanceIntegrationEnvironment} env
 * @param {Date} now
 */
export const creditedMonths = async (env, now) => {
  const report = await buildCreditedTonnageReport({
    ledgerRepository: env.ledgerRepository,
    summaryLogRowStatesRepository: env.summaryLogRowStatesRepository,
    organisationReadRepository: env.organisationReadRepository,
    logger: env.logger,
    now
  })
  return report.data.filter(({ tonnage }) => tonnage.totalCredited !== 0)
}

export const REPROCESSOR_RECEIVED_HEADERS = [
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

export const REPROCESSOR_SENT_ON_HEADERS = [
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

export const REPROCESSED_LOADS_HEADERS = [
  'ROW_ID',
  'DATE_LOAD_LEFT_SITE',
  'PRODUCT_TONNAGE',
  'UK_PACKAGING_WEIGHT_PERCENTAGE',
  'PRODUCT_UK_PACKAGING_WEIGHT_PROPORTION',
  'ADD_PRODUCT_WEIGHT',
  // Product-detail columns: named headers, no value validation
  'PRODUCT_DESCRIPTION',
  'END_OF_WASTE_STANDARDS',
  'WEIGHBRIDGE_TICKET_NUMBER',
  'HAULIER_NAME',
  'HAULIER_VEHICLE_REGISTRATION_NUMBER',
  'CUSTOMER_NAME',
  'CUSTOMER_INVOICE_REFERENCE'
]

export const EXPORTER_HEADERS = [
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
  'DID_WASTE_PASS_THROUGH_AN_INTERIM_SITE',
  'INTERIM_SITE_ID',
  'TONNAGE_PASSED_INTERIM_SITE_RECEIVED_BY_OSR',
  'DATE_RECEIVED_BY_OSR',
  'OSR_ID',
  'TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED',
  'DATE_OF_EXPORT',
  'EXPORT_CONTROLS',
  'BASEL_EXPORT_CODE',
  'CUSTOMS_CODES',
  'CONTAINER_NUMBER',
  'WAS_THE_WASTE_REFUSED',
  'WAS_THE_WASTE_STOPPED',
  // Supplementary columns: named headers, no value validation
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

const TARE_PLUS_PALLET_WEIGHT = 150
const DEFAULT_DATE = '2026-01-15T00:00:00.000Z'
const VALID_FROM = '2026-01-01'
const VALID_TO = '2026-12-31'
// A registered overseas site whose approval starts after the default export
// date, so OSR_ID 200 resolves to found-but-unapproved (ORS_NOT_APPROVED).
const UNAPPROVED_VALID_FROM = '2026-06-01'
/** @type {StatusHistoryEntryOf<StoredRegistrationStatus>[]} */
const APPROVED_HISTORY = [
  { status: 'created', updatedAt: '2024-12-01T00:00:00.000Z' },
  { status: 'approved', updatedAt: '2024-12-15T00:00:00.000Z' }
]

export const createReprocessorReceivedRowValues = (overrides = {}) => {
  const tonnage = overrides.tonnageReceived ?? 1000
  const d = {
    rowId: 1001,
    dateReceived: DEFAULT_DATE,
    ewcCode: '15 01 01',
    wasteDescription: 'Paper - other',
    prnIssued: 'No',
    grossWeight: tonnage + TARE_PLUS_PALLET_WEIGHT,
    tareWeight: 100,
    palletWeight: 50,
    netWeight: tonnage,
    bailingWire: 'No',
    recyclablePropMethod: 'Actual weight (100%)',
    nonTargetWeight: 0,
    recyclablePropPct: 1,
    tonnageReceived: tonnage,
    supplierName: 'Supplier A',
    supplierAddress: '123 Street',
    supplierPostcode: 'AB1 2CD',
    supplierEmail: 'supplier@example.com',
    supplierPhone: '0123456789',
    activitiesCarriedOutBySupplier: 'Activities',
    yourReference: 'REF123',
    weighbridgeTicket: 'WB123',
    carrierName: 'Carrier A',
    cbdRegNumber: 'CBD123',
    carrierVehicleReg: 'AB12 CDE',
    ...overrides
  }
  return [
    d.rowId,
    d.dateReceived,
    d.ewcCode,
    d.wasteDescription,
    d.prnIssued,
    d.grossWeight,
    d.tareWeight,
    d.palletWeight,
    d.netWeight,
    d.bailingWire,
    d.recyclablePropMethod,
    d.nonTargetWeight,
    d.recyclablePropPct,
    d.tonnageReceived,
    d.supplierName,
    d.supplierAddress,
    d.supplierPostcode,
    d.supplierEmail,
    d.supplierPhone,
    d.activitiesCarriedOutBySupplier,
    d.yourReference,
    d.weighbridgeTicket,
    d.carrierName,
    d.cbdRegNumber,
    d.carrierVehicleReg
  ]
}

export const createReprocessorSentOnRowValues = (overrides = {}) => {
  const d = {
    rowId: 5001,
    dateLeft: '2026-01-20T00:00:00.000Z',
    tonnageSent: 100,
    destinationType: 'Reprocessor',
    destinationName: 'Dest A',
    destinationAddress: '456 Road',
    destinationPostcode: 'XY9 8ZW',
    destinationEmail: 'dest@example.com',
    destinationPhone: '0987654321',
    yourReference: 'REF456',
    wasteDescription: 'Paper',
    ewcCode: '15 01 01',
    weighbridgeTicket: 'WB456',
    ...overrides
  }
  return [
    d.rowId,
    d.dateLeft,
    d.tonnageSent,
    d.destinationType,
    d.destinationName,
    d.destinationAddress,
    d.destinationPostcode,
    d.destinationEmail,
    d.destinationPhone,
    d.yourReference,
    d.wasteDescription,
    d.ewcCode,
    d.weighbridgeTicket
  ]
}

export const createReprocessedRowValues = (overrides = {}) => {
  const defaults = {
    rowId: 3001,
    dateLeft: '2026-01-15T00:00:00.000Z',
    productTonnage: 100,
    ukPackagingWeightPercentage: 1,
    productUkPackagingWeightProportion: 100,
    addProductWeight: 'Yes',
    // Product-detail columns (no value validation)
    productDescription: 'Plastic pellets',
    endOfWasteStandards: 'Yes',
    weighbridgeTicketNumber: 'WB123',
    haulierName: 'Haulier A',
    haulierVehicleReg: 'AB12 CDE',
    customerName: 'Customer A',
    customerInvoiceReference: 'INV123'
  }
  const d = { ...defaults, ...overrides }
  return [
    d.rowId,
    d.dateLeft,
    d.productTonnage,
    d.ukPackagingWeightPercentage,
    d.productUkPackagingWeightProportion,
    d.addProductWeight,
    d.productDescription,
    d.endOfWasteStandards,
    d.weighbridgeTicketNumber,
    d.haulierName,
    d.haulierVehicleReg,
    d.customerName,
    d.customerInvoiceReference
  ]
}

const EXPORTER_ROW_DEFAULTS = {
  rowId: 1001,
  dateReceived: '2026-01-15T00:00:00.000Z',
  ewcCode: '03 03 08',
  wasteDescription: 'Glass - pre-sorted',
  prnIssued: 'No',
  grossWeight: 1000,
  tareWeight: 100,
  palletWeight: 50,
  netWeight: 850,
  bailingWire: 'No',
  recyclablePropMethod: 'Actual weight (100%)',
  nonTargetWeight: 0,
  recyclablePropPct: 1,
  tonnageReceived: 850,
  interimSite: 'No',
  interimSiteId: 100,
  interimTonnage: 0,
  dateReceivedByOsr: '2026-01-18T00:00:00.000Z',
  osrId: 100,
  exportTonnage: 100,
  exportDate: '2026-01-20T00:00:00.000Z',
  exportControls: 'Article 18 (Green list)',
  baselCode: 'B3020',
  customsCode: '123456',
  containerNumber: 'CONT123456',
  wasteRefused: 'No',
  wasteStopped: 'No',
  // Supplementary columns (no value validation)
  dateRepatriated: null,
  supplierName: 'Supplier A',
  supplierAddress: '123 Street',
  supplierPostcode: 'AB1 2CD',
  supplierEmail: 'supplier@example.com',
  supplierPhone: '0123456789',
  activitiesCarriedOutBySupplier: 'Baling',
  yourReference: 'REF123',
  weighbridgeTicket: 'WB123',
  wasteTransferNote: 'WTN123',
  loadingSiteName: 'Loading Site A',
  loadingSiteAddress: '456 Road',
  loadingSitePostcode: 'EF3 4GH',
  loadingSiteEmail: 'loading@example.com',
  loadingSitePhone: '0987654321',
  carrierName: 'Carrier A',
  cbd: 'CBDU123456',
  carrierVehicleReg: 'AB12 CDE',
  osrName: 'Overseas Reprocessor A',
  osrCountry: 'Vietnam-VN',
  tonnageReceivedByOsr: 100,
  billOfLadingReference: 'BOL123',
  customsDeclarationNumber: 'CDN123'
}

export const createExporterRowValues = (overrides = {}) => {
  const d = { ...EXPORTER_ROW_DEFAULTS, ...overrides }
  return [
    d.rowId,
    d.dateReceived,
    d.ewcCode,
    d.wasteDescription,
    d.prnIssued,
    d.grossWeight,
    d.tareWeight,
    d.palletWeight,
    d.netWeight,
    d.bailingWire,
    d.recyclablePropMethod,
    d.nonTargetWeight,
    d.recyclablePropPct,
    d.tonnageReceived,
    d.interimSite,
    d.interimSiteId,
    d.interimTonnage,
    d.dateReceivedByOsr,
    d.osrId,
    d.exportTonnage,
    d.exportDate,
    d.exportControls,
    d.baselCode,
    d.customsCode,
    d.containerNumber,
    d.wasteRefused,
    d.wasteStopped,
    d.dateRepatriated,
    d.supplierName,
    d.supplierAddress,
    d.supplierPostcode,
    d.supplierEmail,
    d.supplierPhone,
    d.activitiesCarriedOutBySupplier,
    d.yourReference,
    d.weighbridgeTicket,
    d.wasteTransferNote,
    d.loadingSiteName,
    d.loadingSiteAddress,
    d.loadingSitePostcode,
    d.loadingSiteEmail,
    d.loadingSitePhone,
    d.carrierName,
    d.cbd,
    d.carrierVehicleReg,
    d.osrName,
    d.osrCountry,
    d.tonnageReceivedByOsr,
    d.billOfLadingReference,
    d.customsDeclarationNumber
  ]
}

export const createUploadPayload = (
  organisationId,
  registrationId,
  fileStatus,
  fileId,
  filename,
  includeS3 = true
) => ({
  uploadStatus: 'ready',
  metadata: {
    organisationId,
    registrationId
  },
  form: {
    summaryLogUpload: {
      fileId,
      filename,
      fileStatus,
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      contentLength: 12345,
      checksumSha256: 'abc123def456',
      detectedContentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ...(includeS3 && {
        s3Bucket: 're-ex-summary-logs',
        s3Key: `/organisations/${TEST_ORGANISATION_NUMBER}/registrations/${TEST_REGISTRATION_NUMBER}/${fileId}/${filename}`
      })
    }
  },
  numberOfRejectedFiles: fileStatus === UPLOAD_STATUS.REJECTED ? 1 : 0
})

/** The natural keys every organisation these helpers build is served under. */
export const TEST_ORGANISATION_NUMBER = toOrganisationNumber('500999')
export const TEST_REGISTRATION_NUMBER = toRegistrationNumber('REG123')
export const UPLOAD_YEAR = toYear(2026)

export const registrationUrl = `/organisations/${TEST_ORGANISATION_NUMBER}/registrations/${TEST_REGISTRATION_NUMBER}`
export const accreditationUrl = `${registrationUrl}/accreditations/${UPLOAD_YEAR}`

/** @param {string} summaryLogId */
export const buildGetUrl = (summaryLogId) =>
  `${registrationUrl}/summary-logs/${summaryLogId}`

/**
 * @param {string} summaryLogId
 * @param {{ accredited?: boolean, year?: Year }} [options]
 */
export const buildPostUrl = (
  summaryLogId,
  { accredited = true, year = UPLOAD_YEAR } = {}
) =>
  signedCallback(
    uploadCompletedPath({
      organisationNumber: TEST_ORGANISATION_NUMBER,
      registrationNumber: TEST_REGISTRATION_NUMBER,
      year,
      accredited,
      summaryLogId
    })
  )

/** @param {string} summaryLogId */
export const buildSubmitUrl = (summaryLogId) =>
  `${buildGetUrl(summaryLogId)}/submit`

const POLL_INTERVAL_MS = 50
const DEFAULT_MAX_ATTEMPTS = 20

/**
 * Poll until summary log status changes from the specified status.
 * @param {TestServer} server - Test server instance
 * @param {string} summaryLogId - Summary log ID
 * @param {object} [options] - Polling options
 * @param {string} [options.waitWhile] - Status to wait while (defaults to VALIDATING)
 * @param {number} [options.maxAttempts] - Maximum poll attempts (defaults to 20)
 * @returns {Promise<string>} Final status after polling
 */
export const pollWhileStatus = async (server, summaryLogId, options = {}) => {
  const {
    waitWhile = SUMMARY_LOG_STATUS.VALIDATING,
    maxAttempts = DEFAULT_MAX_ATTEMPTS
  } = options
  let attempts = 0
  let status = waitWhile

  while (status === waitWhile && attempts < maxAttempts) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
    await server.laggingStores.timePassesBetweenRequests()

    const checkResponse = await server.inject({
      method: 'GET',
      url: buildGetUrl(summaryLogId),
      ...asOperator()
    })

    status = JSON.parse(checkResponse.payload).status
    attempts++
  }

  return status
}

/**
 * @param {TestServer} server
 * @param {string} summaryLogId
 */
export const pollForValidation = (server, summaryLogId) =>
  pollWhileStatus(server, summaryLogId, {
    waitWhile: SUMMARY_LOG_STATUS.VALIDATING,
    maxAttempts: DEFAULT_MAX_ATTEMPTS
  })

/**
 * An accredited reprocessor's 2027 received loads, each row defaulting to 100
 * tonnes received in January 2027.
 *
 * @param {Array<Record<string, unknown> & { dwtSupplyId?: number | null }>} rows
 */
export const reprocessorReceivedLoads2027 = (rows) => ({
  RECEIVED_LOADS_FOR_REPROCESSING: {
    location: { sheet: 'Received', row: 7, column: 'A' },
    headers: [...REPROCESSOR_RECEIVED_HEADERS, 'DWT_SUPPLY_ID'],
    rows: rows.map(({ dwtSupplyId = null, ...row }, index) => ({
      rowNumber: 8 + index,
      values: [
        ...createReprocessorReceivedRowValues({
          dateReceived: '2027-01-15T00:00:00.000Z',
          tonnageReceived: 100,
          ...row
        }),
        dwtSupplyId
      ]
    }))
  }
})

/**
 * Submits a summary log as the operator and waits for the submission to
 * finish, returning the submit response and the status it ends in.
 *
 * @param {{ server: TestServer }} env
 * @param {string} summaryLogId
 */
export const submitAndWait = async ({ server }, summaryLogId) => {
  const response = await server.inject({
    method: 'POST',
    url: buildSubmitUrl(summaryLogId),
    ...asOperator()
  })
  const status = await pollWhileStatus(server, summaryLogId, {
    waitWhile: SUMMARY_LOG_STATUS.SUBMITTING
  })
  return { response, status }
}

export const createStandardMeta = (processingType) => ({
  REGISTRATION_NUMBER: {
    value: 'REG123',
    location: { sheet: 'Cover', row: 1, column: 'B' }
  },
  PROCESSING_TYPE: {
    value: processingType,
    location: { sheet: 'Cover', row: 2, column: 'B' }
  },
  MATERIAL: {
    value: 'Paper_and_board',
    location: { sheet: 'Cover', row: 3, column: 'B' }
  },
  TEMPLATE_VERSION: {
    value: 5,
    location: { sheet: 'Cover', row: 4, column: 'B' }
  },
  ACCREDITATION_NUMBER: {
    value: 'ACC-123',
    location: { sheet: 'Cover', row: 5, column: 'B' }
  }
})

export const createWasteBalanceMeta = (processingType) => ({
  REGISTRATION_NUMBER: {
    value: 'REG123',
    location: { sheet: 'Data', row: 1, column: 'B' }
  },
  PROCESSING_TYPE: {
    value: processingType,
    location: { sheet: 'Data', row: 2, column: 'B' }
  },
  MATERIAL: {
    value: 'Paper_and_board',
    location: { sheet: 'Data', row: 3, column: 'B' }
  },
  TEMPLATE_VERSION: {
    value: 5,
    location: { sheet: 'Data', row: 4, column: 'B' }
  },
  ACCREDITATION_NUMBER: {
    value: 'ACC-123',
    location: { sheet: 'Data', row: 5, column: 'B' }
  }
})

/** @param {string} processingType */
export const createRegisteredOnlyMeta = (processingType) => {
  const { ACCREDITATION_NUMBER: _registeredOnlyHasNone, ...meta } =
    createStandardMeta(processingType)
  return {
    ...meta,
    TEMPLATE_VERSION: {
      value: getTemplate(
        DEFAULT_TEMPLATE_YEAR,
        PROCESSING_TYPES.REPROCESSOR_REGISTERED_ONLY
      ).minVersion,
      location: { sheet: 'Cover', row: 4, column: 'B' }
    }
  }
}

/**
 * @param {Record<string, any>} meta
 * @param {Year} year
 */
export const withTemplateYear = (meta, year) => ({
  ...meta,
  TEMPLATE_VERSION: {
    ...meta.TEMPLATE_VERSION,
    value: getTemplate(year, meta.PROCESSING_TYPE.value).minVersion
  }
})

/**
 * @param {Record<string, any>} meta
 * @param {number} version
 */
export const withTemplateVersion = (meta, version) => ({
  ...meta,
  TEMPLATE_VERSION: { ...meta.TEMPLATE_VERSION, value: version }
})

/**
 * @param {Record<string, any>} meta
 * @param {string} value
 */
export const withAccreditationNumber = (meta, value) => ({
  ...meta,
  ACCREDITATION_NUMBER: { ...meta.ACCREDITATION_NUMBER, value }
})

export const openNextYear = () => {
  config.set('openNextYear', true)
  onTestFinished(() => config.reset('openNextYear'))
}

export const allowFutureDates = () => {
  config.set('featureFlags.rejectFutureDates', false)
  onTestFinished(() => config.reset('featureFlags.rejectFutureDates'))
}

export const EXPORTER_2027_HEADERS = [
  ...EXPORTER_HEADERS,
  'PREVIOUS_YEAR_ROW_ID',
  'EXIT_PORT',
  'DWT_EXPORT_ID',
  'DWT_SUPPLY_ID'
]

/** @param {Record<string, any>[]} rows */
export const exporter2027Loads = (rows) => ({
  RECEIVED_LOADS_FOR_EXPORT: {
    location: { sheet: 'Exported (sections 1, 2 and 3)', row: 7, column: 'A' },
    headers: EXPORTER_2027_HEADERS,
    rows: rows.map(
      (
        {
          previousYearRowId = null,
          exitPort = null,
          dwtExportId = null,
          dwtSupplyId = null,
          ...row
        },
        index
      ) => ({
        rowNumber: 8 + index,
        values: [
          ...createExporterRowValues({
            dateReceived: '2027-01-15',
            dateReceivedByOsr: '2027-01-18',
            exportDate: '2027-01-20',
            ...row
          }),
          previousYearRowId,
          exitPort,
          dwtExportId,
          dwtSupplyId
        ]
      })
    )
  }
})

/**
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 * @param {{ summaryLogId: string, fileId: string, year?: Year, accredited?: boolean }} ids - the year and accreditation default to the environment's
 * @param {object} parsed
 */
export const uploadAndValidate = async (
  env,
  { summaryLogId, fileId, year = env.year, accredited = env.accredited },
  parsed
) => {
  env.fileDataMap[fileId] = parsed
  await env.server.inject({
    method: 'POST',
    url: buildPostUrl(summaryLogId, { accredited, year }),
    payload: createUploadPayload(
      env.organisationId,
      env.registrationId,
      UPLOAD_STATUS.COMPLETE,
      fileId,
      `${fileId}.xlsx`
    )
  })
  await pollForValidation(env.server, summaryLogId)
  const response = await env.server.inject({
    method: 'GET',
    url: buildGetUrl(summaryLogId),
    ...asOperator()
  })
  return JSON.parse(response.payload)
}

/** @param {string} summaryLogId */
export const fileIdOf = (summaryLogId) => `file-${summaryLogId}`

/**
 * Uploads a summary log and submits it, failing the test unless it validates
 * and then submits.
 *
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 * @param {Year} year
 * @param {string} summaryLogId
 * @param {object} parsed
 */
export const submitted = async (env, year, summaryLogId, parsed) => {
  const validated = await uploadAndValidate(
    env,
    { summaryLogId, fileId: fileIdOf(summaryLogId), year },
    parsed
  )
  expect(validated.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
  expect((await submitAndWait(env, summaryLogId)).status).toBe(
    SUMMARY_LOG_STATUS.SUBMITTED
  )
}

/**
 * Submits a summary log on 10 January of the next year, while its year is
 * still open, then puts the faked clock back, so a test can upload the next
 * year's log after this one's year has closed.
 *
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 * @param {Year} year
 * @param {string} summaryLogId
 * @param {object} parsed
 */
export const submittedBeforeItsCorrectionDeadline = async (
  env,
  year,
  summaryLogId,
  parsed
) => {
  const now = new Date()
  vi.setSystemTime(new Date(`${nextYear(year)}-01-10T09:00:00.000Z`))
  try {
    await submitted(env, year, summaryLogId, parsed)
  } finally {
    vi.setSystemTime(now)
  }
}

const REPORT_CHANGED_BY = { id: 'u1', name: 'Test User', position: 'Officer' }

/**
 * Creates the report for a period from the submitted summary logs and submits
 * it, closing the period. A monthly period reports under the accreditation
 * for its year; a quarterly one is registered-only.
 *
 * @param {Awaited<ReturnType<typeof setupWasteBalanceIntegrationEnvironment>>} env
 * @param {{ year: Year, cadence: 'monthly' | 'quarterly', period: number }} period
 */
export const submitReport = async (env, { year, cadence, period }) => {
  const organisation =
    await env.organisationReadRepository.findByOrganisationNumberInAllYears(
      env.reportKey.organisationNumber
    )
  assertPresent(organisation)
  const registration =
    organisation.registrations[env.reportKey.registrationNumber]
  const accreditation =
    cadence === 'monthly' ? registration.accreditations[year] : null

  const report = await createReportForPeriod({
    reportsRepository: env.reportsRepository,
    summaryLogsRepository: env.summaryLogsRepository,
    summaryLogRowStatesRepository: env.summaryLogRowStatesRepository,
    packagingRecyclingNotesRepository: env.packagingRecyclingNotesRepository,
    numbers: env.reportKey,
    reportRegistration: { registration, accreditation },
    year,
    cadenceAccreditation: cadenceAccreditationFor(
      cadence,
      accreditation?.accreditationNumber ?? null
    ),
    period,
    submissionNumber: 1,
    requiredPeriods: generateAllPeriodsForYear(cadence, year),
    changedBy: REPORT_CHANGED_BY
  })
  await env.reportsRepository.updateReportStatus({
    reportId: report.id,
    version: report.version,
    status: REPORT_STATUS.READY_TO_SUBMIT,
    slot: REPORT_STATUS_SLOT.READY,
    changedBy: REPORT_CHANGED_BY
  })
  await env.reportsRepository.updateReportStatus({
    reportId: report.id,
    version: report.version + 1,
    status: REPORT_STATUS.SUBMITTED,
    slot: REPORT_STATUS_SLOT.SUBMITTED,
    changedBy: REPORT_CHANGED_BY,
    submissionDeclaredBy: 'Test User'
  })
  await env.server.laggingStores.settled()
}

export const PREVIOUS_YEAR_ACCREDITATION_NUMBER =
  toAccreditationNumber('ACC-122')

export const PREVIOUS_YEAR_ROW_ID = 1500

export const EXPORT_COLUMNS_BLANK = {
  interimSite: null,
  interimSiteId: null,
  interimTonnage: null,
  dateReceivedByOsr: null,
  osrId: null,
  exportTonnage: null,
  exportDate: null,
  exportControls: null,
  baselCode: null,
  customsCode: null,
  containerNumber: null,
  wasteRefused: null,
  wasteStopped: null,
  osrName: null,
  osrCountry: null,
  tonnageReceivedByOsr: null,
  billOfLadingReference: null,
  customsDeclarationNumber: null
}

export const RECEIPT_COLUMNS_AS_THE_2027_TEMPLATE_LEAVES_THEM = {
  dateReceived: null,
  ewcCode: null,
  wasteDescription: null,
  prnIssued: 'No',
  grossWeight: null,
  tareWeight: null,
  palletWeight: null,
  netWeight: 0,
  bailingWire: null,
  recyclablePropMethod: null,
  nonTargetWeight: null,
  recyclablePropPct: null,
  tonnageReceived: null,
  supplierName: null,
  supplierAddress: null,
  supplierPostcode: null,
  supplierEmail: null,
  supplierPhone: null,
  activitiesCarriedOutBySupplier: null
}

export const EXPORTED_IN_JANUARY_2027 = {
  interimSite: 'No',
  dateReceivedByOsr: '2027-01-25',
  osrId: 100,
  exportTonnage: 100,
  exportDate: '2027-01-20',
  exportControls: 'Article 18 (Green list)',
  baselCode: 'B3020',
  customsCode: '123456',
  containerNumber: 'CONT123456',
  wasteRefused: 'No',
  wasteStopped: 'No'
}

/**
 * An accredited exporter's 2026 log holding, for each row, a load received for
 * export in December 2026 and not yet exported, alongside any further tables.
 *
 * @param {Record<string, unknown>[]} rows
 * @param {Record<string, unknown>} [tables]
 */
export const accredited2026LogOf = (rows, tables = {}) => ({
  meta: withAccreditationNumber(
    createWasteBalanceMeta('EXPORTER'),
    PREVIOUS_YEAR_ACCREDITATION_NUMBER
  ),
  data: {
    RECEIVED_LOADS_FOR_EXPORT: {
      location: {
        sheet: 'Exported (sections 1, 2 and 3)',
        row: 7,
        column: 'A'
      },
      headers: EXPORTER_HEADERS,
      rows: rows.map((row, index) => ({
        rowNumber: 8 + index,
        values: createExporterRowValues({
          rowId: PREVIOUS_YEAR_ROW_ID,
          dateReceived: '2026-12-10T00:00:00.000Z',
          ...EXPORT_COLUMNS_BLANK,
          ...row
        })
      }))
    },
    ...tables
  }
})

/**
 * An accredited exporter's 2026 log holding one load received for export in
 * December 2026 and not yet exported.
 *
 * @param {Record<string, unknown>} [row]
 */
export const accredited2026Log = (row = {}) => accredited2026LogOf([row])

/** @param {Record<string, unknown>[]} rows */
export const accredited2027Log = (rows) => ({
  meta: withTemplateYear(createWasteBalanceMeta('EXPORTER'), toYear(2027)),
  data: exporter2027Loads(rows)
})

/**
 * The 2027 row completing the 2026 load: the receipt columns as the template
 * leaves them, the export columns supplied.
 *
 * @param {Record<string, unknown>} [row]
 */
export const linkedRow = (row = {}) => ({
  rowId: 1001,
  previousYearRowId: PREVIOUS_YEAR_ROW_ID,
  ...RECEIPT_COLUMNS_AS_THE_2027_TEMPLATE_LEAVES_THEM,
  ...EXPORT_COLUMNS_BLANK,
  ...EXPORTED_IN_JANUARY_2027,
  ...row
})

/**
 * @param {string} sheet
 * @param {Record<string, unknown>[]} rows
 */
export const tableOf = (sheet, rows) => ({
  location: { sheet, row: 7, column: 'A' },
  headers: Object.keys(rows[0] ?? {}),
  rows: rows.map((row, index) => ({
    rowNumber: 8 + index,
    values: Object.values(row)
  }))
})

export const REGISTERED_ONLY_EXPORTED_ROW = {
  ROW_ID: 2001,
  TONNAGE_OF_UK_PACKAGING_WASTE_EXPORTED: 9.5,
  DATE_OF_EXPORT: '2026-12-20T00:00:00.000Z',
  OSR_ID: 100,
  BASEL_EXPORT_CODE: 'B3020',
  WAS_THE_WASTE_REFUSED: null,
  WAS_THE_WASTE_STOPPED: null,
  DATE_THE_REFUSED_STOPPED_WASTE_REPATRIATED: null,
  OSR_NAME: 'Overseas Reprocessor A',
  OSR_COUNTRY: 'Vietnam-VN',
  CUSTOMS_CODES: '123456',
  CONTAINER_NUMBER: 'CONT123456'
}

/**
 * A registered-only exporter's 2026 log holding one load exported in
 * December 2026.
 *
 * @param {Record<string, unknown>} [row]
 */
export const registeredOnly2026Log = (row = {}) => ({
  meta: createRegisteredOnlyMeta('EXPORTER_REGISTERED_ONLY'),
  data: {
    LOADS_EXPORTED: tableOf('Exported', [
      { ...REGISTERED_ONLY_EXPORTED_ROW, ...row }
    ])
  }
})

/**
 * A registered-only exporter's 2027 log holding rows linked to the 2026 load,
 * one unless more are given.
 *
 * @param {Record<string, unknown>} [row]
 * @param {...Record<string, unknown>} moreRows
 */
export const registeredOnly2027Log = (row = {}, ...moreRows) => ({
  meta: withTemplateYear(
    createRegisteredOnlyMeta('EXPORTER_REGISTERED_ONLY'),
    toYear(2027)
  ),
  data: {
    LOADS_EXPORTED: tableOf(
      'Exported',
      [row, ...moreRows].map((cells) => ({
        ...REGISTERED_ONLY_EXPORTED_ROW,
        ROW_ID: 2002,
        PREVIOUS_YEAR_ROW_ID: 2001,
        EXIT_PORT: null,
        DWT_EXPORT_ID: null,
        ...cells
      }))
    )
  }
})

/**
 * A registered-only exporter set up for 2027 with its 2026 log submitted.
 *
 * @param {Record<string, unknown>} [previousYearRow]
 */
export const setupRegisteredOnlyWith2026Row = async (previousYearRow = {}) => {
  openNextYear()
  allowFutureDates()
  const env = await setupWasteBalanceIntegrationEnvironment({
    processingType: 'exporter',
    accredited: false,
    year: toYear(2027)
  })
  await submittedBeforeItsCorrectionDeadline(
    env,
    toYear(2026),
    'log-2026',
    registeredOnly2026Log(previousYearRow)
  )
  return env
}

/**
 * @param {{ rowId: number, month: string }} load
 * @param {{ monthHeader?: string, tonnageHeader?: string }} [headers]
 */
export const createRegisteredOnlyReceivedRow = (
  { rowId, month },
  {
    monthHeader = 'MONTH_RECEIVED_FOR_REPROCESSING',
    tonnageHeader = 'TONNAGE_RECEIVED_FOR_RECYCLING'
  } = {}
) => ({
  ROW_ID: rowId,
  [monthHeader]: month,
  NET_WEIGHT: 10.5,
  HOW_DID_YOU_CALCULATE_RECYCLABLE_PROPORTION: 'Actual weight (100%)',
  RECYCLABLE_PROPORTION_PERCENTAGE: 0.95,
  [tonnageHeader]: 9.975,
  SUPPLIER_NAME: 'Supplier Co',
  SUPPLIER_ADDRESS: '1 High St',
  SUPPLIER_POSTCODE: 'SW1A 1AA',
  SUPPLIER_EMAIL: 'supplier@example.com',
  SUPPLIER_PHONE_NUMBER: '01234567',
  ACTIVITIES_CARRIED_OUT_BY_SUPPLIER: 'Sorting'
})

/**
 * @param {Parameters<typeof createInMemorySummaryLogExtractor>[0]} extractorData
 * @param {{ reprocessingType?: ReprocessingType }} [options]
 */
export const createTestInfrastructure = async (
  extractorData,
  { reprocessingType = 'input' } = {}
) => {
  const mockLogger = createMockLogger()
  const laggingStores = createLaggingStores()

  const summaryLogsRepositoryFactory =
    createInMemorySummaryLogsRepository(laggingStores)
  const uploadsRepository = createInMemoryUploadsRepository()
  const summaryLogsRepository = summaryLogsRepositoryFactory(mockLogger)

  const organisationReadRepository = createInMemoryOrganisationReadRepository([
    buildComplexTestReadOrg({
      processingType: 'reprocessor',
      reprocessingType,
      material: 'paper'
    })
  ])()

  const summaryLogExtractor = createInMemorySummaryLogExtractor(extractorData)
  const ledgerRepository = createInMemoryLedgerRepository([], laggingStores)()
  const summaryLogRowStatesRepository =
    createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()

  const validateSummaryLog = createSummaryLogsValidator({
    summaryLogsRepository,
    organisationReadRepository,
    summaryLogRowStatesRepository,
    ledgerRepository,
    reportsService: createReportsService(createInMemoryReportsRepository()()),
    summaryLogExtractor,
    logger: mockLogger
  })

  const server = await createTestServer({
    laggingStores,
    repositories: {
      summaryLogsRepository: summaryLogsRepositoryFactory,
      organisationReadRepository: () => organisationReadRepository,
      uploadsRepository
    },
    workers: {
      summaryLogsWorker: { validate: validateSummaryLog }
    }
  })

  return { server, summaryLogsRepository }
}

/**
 * @typedef {{
 *   processingType?: string,
 *   reprocessingType?: ReprocessingType,
 *   material?: Material,
 *   organisationId?: string,
 *   registrationId?: string,
 *   accredited?: boolean,
 *   accreditationValidFrom?: string,
 *   previousYearAccreditationNumber?: import('#domain/organisations/numbers.js').AccreditationNumber,
 *   previousYearAccreditationValidFrom?: string,
 *   previousYearAccreditationSuspendedOn?: string,
 *   year?: Year,
 *   config?: NonNullable<Parameters<typeof createTestServer>[0]>['config'],
 *   ledgerRepository?: import('#waste-balances/repository/ledger-port.js').WasteBalanceLedgerRepository,
 *   summaryLogRowStatesRepository?: import('#waste-records/index.js').SummaryLogRowStatesRepository
 * }} WasteBalanceEnvironmentOptions
 */

/**
 * Also keeps `year` open on the clock for the test, unless the test has set
 * its own (`keepTheClockIn`).
 *
 * @param {WasteBalanceEnvironmentOptions} [options]
 */
export const setupWasteBalanceIntegrationEnvironment = async ({
  processingType = 'exporter',
  reprocessingType = 'input',
  material = 'paper',
  organisationId = new ObjectId().toString(),
  registrationId = new ObjectId().toString(),
  accredited = true,
  year = UPLOAD_YEAR,
  accreditationValidFrom = `${year}-01-01`,
  previousYearAccreditationNumber,
  previousYearAccreditationValidFrom,
  previousYearAccreditationSuspendedOn,
  config,
  ledgerRepository: givenLedgerRepository,
  summaryLogRowStatesRepository: givenRowStatesRepository
} = {}) => {
  keepTheClockIn(year)
  const accreditationId = 'ACC-123'
  const laggingStores = createLaggingStores()
  const ledgerRepository =
    givenLedgerRepository ?? createInMemoryLedgerRepository([], laggingStores)()
  const summaryLogRowStatesRepository =
    givenRowStatesRepository ??
    createInMemorySummaryLogRowStatesRepository(undefined, laggingStores)()
  const summaryLogsRepositoryFactory =
    createInMemorySummaryLogsRepository(laggingStores)
  const reportsRepository = createInMemoryReportsRepository(
    undefined,
    laggingStores
  )()
  const mockLogger = createMockLogger()
  const uploadsRepository = createInMemoryUploadsRepository()
  const summaryLogsRepository = summaryLogsRepositoryFactory(mockLogger)

  const testOrg = buildComplexTestOrg({
    registrationId,
    accreditationId,
    processingType,
    reprocessingType,
    material,
    accredited,
    accreditationValidFrom,
    accreditationValidTo: `${year}-12-31`
  })
  testOrg.id = organisationId
  const organisationReadRepository = createInMemoryOrganisationReadRepository([
    buildComplexTestReadOrg({
      processingType,
      reprocessingType,
      material,
      accredited,
      accreditationValidFrom,
      previousYearAccreditationNumber,
      previousYearAccreditationValidFrom,
      previousYearAccreditationSuspendedOn
    })
  ])()

  const organisationAdministrationRepository =
    createInMemoryOrganisationsRepository(
      [{ ...testOrg, status: 'active' }],
      laggingStores
    )()

  const systemLogsForBalanceAudit = {
    insert: vi.fn().mockResolvedValue(undefined),
    insertMany: vi.fn().mockResolvedValue(undefined),
    find: vi.fn(),
    findSummaryLogSubmitActors: vi.fn()
  }

  const wasteBalanceService = createWasteBalanceService(
    ledgerRepository,
    systemLogsForBalanceAudit
  )

  const fileDataMap = {}
  const dynamicExtractor = {
    extract: async (summaryLog) => {
      const fileId = summaryLog?.file?.id
      if (!fileId || !Object.hasOwn(fileDataMap, fileId)) {
        throw new Error(
          `No test file data found in fileDataMap for summary log file id: ${fileId}`
        )
      }
      return fileDataMap[fileId]
    }
  }

  const packagingRecyclingNotesRepositoryFactory =
    createInMemoryPackagingRecyclingNotesRepository([], [], laggingStores)
  const packagingRecyclingNotesRepository =
    packagingRecyclingNotesRepositoryFactory(mockLogger)

  const summaryLogsWorker = createTestSubmitterWorker({
    logger: mockLogger,
    summaryLogsRepository,
    organisationReadRepository,
    ledgerRepository,
    wasteBalanceService,
    reportsService: createReportsService(reportsRepository),
    onSummaryLogUploaded: createOnSummaryLogUploaded({
      reportsRepository,
      systemLogsRepository:
        createInMemorySystemLogsRepository(laggingStores)(mockLogger)
    }),
    validateSummaryLog: createSummaryLogsValidator({
      summaryLogsRepository,
      organisationReadRepository,
      summaryLogRowStatesRepository,
      ledgerRepository,
      reportsService: createReportsService(reportsRepository),
      summaryLogExtractor: dynamicExtractor,
      logger: mockLogger
    })
  })

  const server = await createTestServer({
    config,
    laggingStores,
    repositories: {
      summaryLogsRepository: () => summaryLogsRepository,
      summaryLogRowStatesRepository: () => summaryLogRowStatesRepository,
      reportsRepository: () => reportsRepository,
      uploadsRepository,
      ledgerRepository: () => ledgerRepository,
      wasteBalanceService: () => wasteBalanceService,
      packagingRecyclingNotesRepository: () =>
        packagingRecyclingNotesRepository,
      organisationAdministrationRepository: () =>
        organisationAdministrationRepository,
      organisationReadRepository: () => organisationReadRepository
    },
    workers: { summaryLogsWorker }
  })

  return {
    server,
    summaryLogsRepository,
    wasteBalanceService,
    packagingRecyclingNotesRepository,
    organisationAdministrationRepository,
    organisationReadRepository,
    organisationId,
    registrationId,
    reportKey: reportKeyOf(testOrg, testOrg.registrations[0]),
    accreditationId,
    organisationNumber: TEST_ORGANISATION_NUMBER,
    registrationNumber: TEST_REGISTRATION_NUMBER,
    accreditationNumber: accredited ? TEST_ACCREDITATION_NUMBER : null,
    year,
    accredited,
    fileDataMap,
    ledgerRepository,
    summaryLogRowStatesRepository,
    systemLogsForBalanceAudit,
    reportsRepository,
    redeliverValidation: summaryLogsWorker.redeliverValidation,
    logger: mockLogger
  }
}

const TEST_SYNC_USER = {
  id: 'test-user',
  email: 'test-user@example.com',
  scope: ['some-scope'],
  role: null
}

/**
 * A summary logs worker that runs each command in process, as the queue
 * consumer would. It keeps the version each validation was queued at, so a
 * test can redeliver that validation as the queue would.
 *
 * @param {Omit<Parameters<typeof submitSummaryLog>[2], 'user' | 'onSummaryLogUploaded'> & {
 *   validateSummaryLog: ReturnType<typeof createSummaryLogsValidator>,
 *   onSummaryLogUploaded?: Parameters<typeof submitSummaryLog>[2]['onSummaryLogUploaded']
 * }} deps
 * @returns {SummaryLogsCommandExecutor & {
 *   redeliverValidation: (summaryLogId: SummaryLogId) => Promise<SummaryLogVersion>
 * }}
 */
export const createTestSubmitterWorker = ({
  validateSummaryLog,
  onSummaryLogUploaded = async () => {},
  ...submitDeps
}) => {
  /** @type {Map<SummaryLogId, number>} */
  const queuedVersions = new Map()
  return {
    validate: async (summaryLogId, version) => {
      queuedVersions.set(summaryLogId, version)
      await validateSummaryLog(summaryLogId, version)
    },
    redeliverValidation: (summaryLogId) => {
      const version = queuedVersions.get(summaryLogId)
      assert(version, `No validation was queued for ${summaryLogId}`)
      return validateSummaryLog(summaryLogId, version)
    },
    submit: async (summaryLogId, version) => {
      await submitSummaryLog(summaryLogId, version, {
        ...submitDeps,
        user: TEST_SYNC_USER,
        onSummaryLogUploaded
      })
    }
  }
}

/**
 * A registration the organisation read model serves under the test keys, so
 * the natural-key routes find it. Built on the full fixture, whose own
 * accreditation link is dropped: the overrides decide it.
 *
 * @param {Record<string, unknown> & { wasteProcessingType: string }} overrides
 */
export const servedTestRegistration = (overrides) => {
  const { accreditationId: _fixtureLink, ...fixture } = buildRegistration({
    wasteProcessingType: overrides.wasteProcessingType
  })
  return partialMock({
    ...fixture,
    registrationNumber: TEST_REGISTRATION_NUMBER,
    status: 'approved',
    statusHistory: APPROVED_HISTORY,
    validFrom: VALID_FROM,
    ...overrides
  })
}

/**
 * An accreditation the organisation read model serves, built on the full
 * fixture.
 *
 * @param {Record<string, unknown> & { wasteProcessingType: string }} overrides
 */
export const servedTestAccreditation = (overrides) =>
  partialMock({
    ...buildAccreditation(
      partialMock({ wasteProcessingType: overrides.wasteProcessingType })
    ),
    statusHistory: APPROVED_HISTORY,
    validFrom: VALID_FROM,
    validTo: VALID_TO,
    ...overrides
  })

/**
 * Creates a complex test organisation with registrations and accreditations.
 * @param {object} options
 * @param {string} options.registrationId
 * @param {string} options.accreditationId
 * @param {string} options.processingType
 * @param {string} options.reprocessingType
 * @param {string} options.material
 * @param {boolean} [options.accredited] - When false, builds a registered-only registration (no accreditation, quarterly cadence)
 * @param {string} [options.accreditationValidFrom] - The date the accreditation's window opens
 * @param {string} [options.accreditationValidTo] - The date the accreditation's window closes
 * @returns {Object} Test organisation with registrations and accreditations
 */
export const TEST_OVERSEAS_SITE_ID = 'test-overseas-site-100'
const TEST_UNAPPROVED_OVERSEAS_SITE_ID = 'test-overseas-site-200'

const buildComplexTestOrg = ({
  registrationId,
  accreditationId,
  processingType,
  reprocessingType,
  material,
  accredited = true,
  accreditationValidFrom = VALID_FROM,
  accreditationValidTo = VALID_TO
}) => {
  const registration = {
    id: registrationId,
    material: /** @type {AppliedForMaterial} */ (material),
    wasteProcessingType: processingType,
    reprocessingType: /** @type {ReprocessingType} */ (reprocessingType),
    formSubmission: { id: registrationId, time: new Date() },
    submittedToRegulator: REGULATOR.EA,
    // A registered-only operator has no accreditation, which makes the
    // registration report on a quarterly cadence rather than monthly.
    ...(accredited && { accreditationId }),
    ...(processingType === 'exporter' && {
      overseasSites: {
        100: { overseasSiteId: TEST_OVERSEAS_SITE_ID },
        200: { overseasSiteId: TEST_UNAPPROVED_OVERSEAS_SITE_ID }
      }
    })
  }

  return buildReadOrganisation({
    organisationNumber: TEST_ORGANISATION_NUMBER,
    status: 'active',
    registrations: [servedTestRegistration(registration)],
    accreditations: accredited
      ? [
          servedTestAccreditation({
            wasteProcessingType: processingType,
            id: accreditationId,
            accreditationNumber: TEST_ACCREDITATION_NUMBER,
            validFrom: accreditationValidFrom,
            validTo: accreditationValidTo,
            material,
            submittedToRegulator: 'ea',
            site: {
              address: {
                line1: '123 Test Street',
                postcode: 'AB1 2CD'
              }
            },
            statusHistory: APPROVED_HISTORY
          })
        ]
      : []
  })
}

/**
 * The organisation `buildComplexTestOrg` builds, as the read model serves it:
 * its registration under the test keys, approved from `VALID_FROM`, and its
 * accreditation for the year of `accreditationValidFrom` when accredited,
 * approved from `accreditationValidFrom`, and, given its number, the
 * accreditation for the year before, approved from
 * `previousYearAccreditationValidFrom`, or the start of that year.
 *
 * @param {{
 *   processingType: string,
 *   reprocessingType: ReprocessingType,
 *   material: Material,
 *   accredited?: boolean,
 *   accreditationValidFrom?: string,
 *   withOverseasSites?: boolean,
 *   accreditationNumber?: import('#domain/organisations/numbers.js').AccreditationNumber,
 *   previousYearAccreditationNumber?: import('#domain/organisations/numbers.js').AccreditationNumber,
 *   previousYearAccreditationValidFrom?: string,
 *   previousYearAccreditationSuspendedOn?: string
 * }} options
 * @returns {import('#organisation-read-model/index.js').Organisation}
 */
const buildComplexTestReadOrg = ({
  processingType,
  reprocessingType,
  material,
  accredited = true,
  accreditationValidFrom = VALID_FROM,
  withOverseasSites = true,
  accreditationNumber = TEST_ACCREDITATION_NUMBER,
  previousYearAccreditationNumber,
  previousYearAccreditationValidFrom,
  previousYearAccreditationSuspendedOn
}) => {
  const isExporter = processingType === 'exporter'
  /** @param {string} approvedAt */
  const approvedFrom = (approvedAt) => ({
    current: /** @type {const} */ ('approved'),
    lastUpdatedAt: '2023-12-15T00:00:00.000Z',
    timeline: [
      {
        status: /** @type {const} */ ('approved'),
        at: `${approvedAt}T00:00:00.000Z`
      }
    ]
  })
  /**
   * @param {string} approvedAt
   * @param {string | undefined} suspendedOn
   */
  const accreditationStatusFrom = (approvedAt, suspendedOn) => {
    const approved = approvedFrom(approvedAt)
    return suspendedOn
      ? {
          ...approved,
          current: /** @type {const} */ ('suspended'),
          timeline: [
            ...approved.timeline,
            {
              status: /** @type {const} */ ('suspended'),
              at: `${suspendedOn}T00:00:00.000Z`
            }
          ]
        }
      : approved
  }
  const accreditationYear = utcYearOf(accreditationValidFrom)
  const followingYear = nextYear(accreditationYear)
  const accreditations = [
    ...(previousYearAccreditationNumber
      ? [
          buildReadAccreditation({
            accreditationNumber: previousYearAccreditationNumber,
            status: accreditationStatusFrom(
              previousYearAccreditationValidFrom ??
                `${previousYear(accreditationYear)}-01-01`,
              previousYearAccreditationSuspendedOn
            ),
            year: previousYear(accreditationYear)
          })
        ]
      : []),
    buildReadAccreditation({
      accreditationNumber,
      status: approvedFrom(accreditationValidFrom),
      year: accreditationYear
    })
  ]
  const common = {
    material,
    status: approvedFrom(VALID_FROM)
  }
  const registration = isExporter
    ? buildReadExporterRegistration({
        ...common,
        overseasSites: withOverseasSites
          ? {
              100: {
                name: 'Test Overseas Site',
                address: {
                  line1: '1 Test Road',
                  townOrCity: 'Berlin',
                  country: 'Germany'
                }
              },
              200: {
                name: 'Test Unapproved Overseas Site',
                address: {
                  line1: '2 Test Road',
                  townOrCity: 'Hamburg',
                  country: 'Germany'
                }
              }
            }
          : {},
        accreditations: accredited
          ? accreditationsByYear(
              ...accreditations.map((accreditation) =>
                buildReadExporterAccreditation({
                  ...accreditation,
                  overseasSites: {
                    100: {
                      name: 'Site 100',
                      country: 'Germany',
                      status: 'approved',
                      approvedOn: calendarDate(VALID_FROM)
                    },
                    200: {
                      name: 'Site 200',
                      country: 'Germany',
                      status: 'approved',
                      approvedOn: calendarDate(UNAPPROVED_VALID_FROM)
                    }
                  }
                })
              )
            )
          : {}
      })
    : buildReadReprocessorRegistration({
        ...common,
        reprocessingType,
        accreditations: accredited
          ? accreditationsByYear(...accreditations)
          : {}
      })
  return buildServedOrganisation({
    organisationNumber: TEST_ORGANISATION_NUMBER,
    registrations: {
      [TEST_REGISTRATION_NUMBER]: withStandingThrough(
        registration,
        followingYear
      )
    }
  })
}

/**
 * The organisation `servedTestRegistration` builds, as the read model serves
 * it under the test keys: registered only, or accredited for `UPLOAD_YEAR` from
 * `VALID_FROM` when given an `accreditationNumber`, as
 * `servedTestAccreditation` builds it.
 *
 * @param {{
 *   wasteProcessingType: string,
 *   material?: Material,
 *   reprocessingType?: ReprocessingType,
 *   accreditationNumber?: import('#domain/organisations/numbers.js').AccreditationNumber
 * }} options
 */
export const servedTestReadOrganisation = ({
  wasteProcessingType,
  material = wasteProcessingType === 'exporter' ? 'plastic' : 'glass_re_melt',
  reprocessingType = 'input',
  accreditationNumber
}) =>
  buildComplexTestReadOrg({
    processingType: wasteProcessingType,
    reprocessingType,
    material,
    accredited: accreditationNumber !== undefined,
    accreditationNumber,
    withOverseasSites: false
  })
