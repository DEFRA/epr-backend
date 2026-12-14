import { toYear } from '#common/helpers/dates/year.js'
import { randomBytes } from 'crypto'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createInMemorySystemLogsRepository } from '#system-logs/test-support.js'
import { CADENCE } from '#reports/domain/cadence.js'
import { logger } from '#common/helpers/logging/logger.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

/**
 * @import { Report } from '#reports/repository/port.js'
 */

/** @typedef {import('#system-logs/index.js').SystemLogsRepository} SystemLogsRepository */

/**
 * Casts a deliberately-partial report fixture to the full {@link Report} type.
 * The audit functions only read `status.currentStatus`.
 * @param {unknown} value
 * @returns {Report}
 */
const asReport = (value) => /** @type {Report} */ (value)

const mockAudit = vi.fn()

vi.mock('@defra/cdp-auditing', () => ({
  audit: (...args) => mockAudit(...args)
}))

const {
  auditReportStatusTransition,
  auditReportCreate,
  auditReportDelete,
  auditMarkReportsStale,
  auditMarkReportsRequiringResubmission,
  auditReportRequestResubmission,
  MARK_STALE_ACTION
} = await import('./audit.js')

const mockInsert = vi.fn()

const ORGANISATION_NUMBER = toOrganisationNumber('500001')
const REGISTRATION_NUMBER = toRegistrationNumber('R25SR500000001PA')
const ACCREDITATION_NUMBER = toAccreditationNumber('A25SR500010912PL')

let systemLogsRepository
/** @type {import('#common/helpers/lagging-store.js').LaggingStores} */
let laggingStores

const createMockRequest = () =>
  /** @type {import('#common/hapi-types.js').HapiRequest & { systemLogsRepository: SystemLogsRepository }} */ ({
    auth: {
      credentials: {
        id: 'user-1',
        email: 'user@example.gov.uk',
        scope: ['standardUser']
      }
    },
    systemLogsRepository
  })

const findStoredLog = async () => {
  const { systemLogs } = await systemLogsRepository.find({ limit: 10 })
  return systemLogs[0]
}

const user = {
  id: 'user-1',
  email: 'user@example.gov.uk',
  scope: ['standardUser']
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2025-06-01T12:00:00.000Z'))
  laggingStores = createLaggingStores()
  systemLogsRepository =
    createInMemorySystemLogsRepository(laggingStores)(logger)
})

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('auditReportStatusTransition', () => {
  const params = {
    organisationNumber: toOrganisationNumber('500001'),
    registrationNumber: toRegistrationNumber('R25SR500010912PL'),
    accreditationNumber: ACCREDITATION_NUMBER,
    year: toYear(2025),
    cadence: CADENCE.quarterly,
    period: 1,
    submissionNumber: 1,
    reportId: 'rep-1',
    previous: asReport({
      id: 'rep-1',
      version: 1,
      status: { currentStatus: 'in_progress' }
    }),
    next: asReport({
      id: 'rep-1',
      version: 2,
      status: { currentStatus: 'ready_to_submit' }
    })
  }

  it('sends CDP audit event', async () => {
    await auditReportStatusTransition(createMockRequest(), params)

    expect(mockAudit).toHaveBeenCalledWith({
      event: {
        category: 'waste-reporting',
        subCategory: 'reports',
        action: 'status-transition'
      },
      context: params,
      user
    })
  })

  it('records system log', async () => {
    await auditReportStatusTransition(createMockRequest(), params)

    await laggingStores.settled()
    const storedLog = await findStoredLog()
    expect(storedLog).toEqual({
      createdAt: new Date('2025-06-01T12:00:00.000Z'),
      createdBy: user,
      event: {
        category: 'waste-reporting',
        subCategory: 'reports',
        action: 'status-transition'
      },
      context: params
    })
  })

  it('strips previous and next from CDP audit event when payload is oversized', async () => {
    const veryLongString = randomBytes(1e6).toString('hex')
    const oversizedParams = {
      organisationNumber: toOrganisationNumber('500001'),
      registrationNumber: toRegistrationNumber('R25SR500010912PL'),
      accreditationNumber: ACCREDITATION_NUMBER,
      year: toYear(2025),
      cadence: CADENCE.quarterly,
      period: 1,
      submissionNumber: 1,
      reportId: 'rep-1',
      previous: asReport({
        id: 'rep-1',
        version: 1,
        status: { currentStatus: 'in_progress' },
        veryLongString
      }),
      next: asReport({
        id: 'rep-1',
        version: 2,
        status: { currentStatus: 'ready_to_submit' },
        veryLongString
      })
    }

    await auditReportStatusTransition(createMockRequest(), oversizedParams)

    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: {
          category: 'waste-reporting',
          subCategory: 'reports',
          action: 'status-transition'
        },
        context: {
          organisationNumber: toOrganisationNumber('500001'),
          registrationNumber: toRegistrationNumber('R25SR500010912PL'),
          accreditationNumber: ACCREDITATION_NUMBER,
          year: toYear(2025),
          cadence: CADENCE.quarterly,
          period: 1,
          submissionNumber: 1,
          reportId: 'rep-1',
          previous: { status: 'in_progress' },
          next: { status: 'ready_to_submit' }
        }
      })
    )

    await laggingStores.settled()
    const storedLog = await findStoredLog()
    expect(storedLog.event).toEqual({
      category: 'waste-reporting',
      subCategory: 'reports',
      action: 'status-transition'
    })
    expect(storedLog.context).toEqual(oversizedParams)
  })
})

describe('auditReportDelete', () => {
  const params = {
    organisationNumber: toOrganisationNumber('500001'),
    registrationNumber: toRegistrationNumber('R25SR500010912PL'),
    accreditationNumber: ACCREDITATION_NUMBER,
    year: toYear(2025),
    cadence: CADENCE.quarterly,
    period: 1,
    submissionNumber: 1,
    reportId: 'rep-1',
    previous: asReport({
      id: 'rep-1',
      version: 1,
      status: { currentStatus: 'in_progress' }
    })
  }

  it('sends CDP audit event with action: delete', async () => {
    await auditReportDelete(createMockRequest(), params)

    expect(mockAudit).toHaveBeenCalledWith({
      event: {
        category: 'waste-reporting',
        subCategory: 'reports',
        action: 'delete'
      },
      context: params,
      user
    })
  })

  it('records system log', async () => {
    await auditReportDelete(createMockRequest(), params)

    await laggingStores.settled()
    const storedLog = await findStoredLog()
    expect(storedLog).toEqual({
      createdAt: new Date('2025-06-01T12:00:00.000Z'),
      createdBy: user,
      event: {
        category: 'waste-reporting',
        subCategory: 'reports',
        action: 'delete'
      },
      context: params
    })
  })

  it('strips previous to { status } in CDP audit event when payload is oversized', async () => {
    const veryLongString = randomBytes(1e6).toString('hex')
    const oversizedParams = {
      organisationNumber: toOrganisationNumber('500001'),
      registrationNumber: toRegistrationNumber('R25SR500010912PL'),
      accreditationNumber: ACCREDITATION_NUMBER,
      year: toYear(2025),
      cadence: CADENCE.quarterly,
      period: 1,
      submissionNumber: 1,
      reportId: 'rep-1',
      previous: asReport({
        id: 'rep-1',
        version: 1,
        status: { currentStatus: 'in_progress' },
        veryLongString
      })
    }

    await auditReportDelete(createMockRequest(), oversizedParams)

    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        event: {
          category: 'waste-reporting',
          subCategory: 'reports',
          action: 'delete'
        },
        context: {
          organisationNumber: toOrganisationNumber('500001'),
          registrationNumber: toRegistrationNumber('R25SR500010912PL'),
          accreditationNumber: ACCREDITATION_NUMBER,
          year: toYear(2025),
          cadence: CADENCE.quarterly,
          period: 1,
          submissionNumber: 1,
          reportId: 'rep-1',
          previous: { status: 'in_progress' }
        }
      })
    )

    await laggingStores.settled()
    const storedLog = await findStoredLog()
    expect(storedLog.event).toEqual({
      category: 'waste-reporting',
      subCategory: 'reports',
      action: 'delete'
    })
    expect(storedLog.context).toEqual(oversizedParams)
  })
})

const systemActor = { id: 'system', email: 'system', scope: [], role: null }

const buildSystemLogsRepository = (
  /** @type {import('vitest').Mock} */ insertMany
) =>
  /** @type {SystemLogsRepository} */ (
    /** @type {unknown} */ ({
      insert: mockInsert,
      insertMany,
      find: vi.fn(),
      findSummaryLogSubmitActors: vi.fn()
    })
  )

const summaryLogChanged = {
  uploadedAt: '2025-06-01T12:00:00.000Z',
  summaryLogId: toSummaryLogFileId('sl-id-00000000-0000-0000-0000-000000000001')
}

const prnCancelled = {
  occurredAt: '2025-06-01T12:00:00.000Z',
  prnId: 'prn-id-00000000-0000-0000-0000-000000000001'
}

/** @type {import('#reports/repository/port.js').ReportResubmissionRequired} */
const resubmissionRequired = {
  closedPeriodRestated: {
    uploadedAt: '2025-06-01T12:00:00.000Z',
    summaryLogId: toSummaryLogFileId(
      'sl-id-00000000-0000-0000-0000-000000000001'
    )
  }
}

const flaggedReport = {
  reportId: 'rep-1',
  accreditationNumber: ACCREDITATION_NUMBER,
  year: toYear(2025),
  cadence: CADENCE.quarterly,
  period: 1,
  submissionNumber: 1
}

describe.each([
  {
    name: 'auditMarkReportsStale (summary log)',
    action: MARK_STALE_ACTION.SUMMARY_LOG_CHANGED,
    field: 'stale',
    flag: { summaryLogChanged },
    run: (/** @type {SystemLogsRepository} */ systemLogsRepository) =>
      auditMarkReportsStale({
        systemLogsRepository,
        organisationNumber: ORGANISATION_NUMBER,
        registrationNumber: REGISTRATION_NUMBER,
        reportsMarkedStale: [
          { ...flaggedReport, stale: { summaryLogChanged } }
        ],
        action: MARK_STALE_ACTION.SUMMARY_LOG_CHANGED
      })
  },
  {
    name: 'auditMarkReportsStale (PRN cancelled)',
    action: MARK_STALE_ACTION.PRN_CANCELLED,
    field: 'stale',
    flag: { prnCancelled },
    run: (/** @type {SystemLogsRepository} */ systemLogsRepository) =>
      auditMarkReportsStale({
        systemLogsRepository,
        organisationNumber: ORGANISATION_NUMBER,
        registrationNumber: REGISTRATION_NUMBER,
        reportsMarkedStale: [{ ...flaggedReport, stale: { prnCancelled } }],
        action: MARK_STALE_ACTION.PRN_CANCELLED
      })
  },
  {
    name: 'auditMarkReportsRequiringResubmission',
    action: 'mark-requiring-resubmission',
    field: 'resubmissionRequired',
    flag: resubmissionRequired,
    run: (/** @type {SystemLogsRepository} */ systemLogsRepository) =>
      auditMarkReportsRequiringResubmission({
        systemLogsRepository,
        organisationNumber: ORGANISATION_NUMBER,
        registrationNumber: REGISTRATION_NUMBER,
        reportsRequiringResubmission: [
          { ...flaggedReport, resubmissionRequired }
        ]
      })
  }
])('$name', ({ action, field, flag, run }) => {
  const mockInsertMany = vi.fn()

  const event = { category: 'waste-reporting', subCategory: 'reports', action }

  const context = {
    ...flaggedReport,
    organisationNumber: ORGANISATION_NUMBER,
    registrationNumber: REGISTRATION_NUMBER,
    previous: { [field]: null },
    next: { [field]: flag }
  }

  beforeEach(() => {
    mockInsertMany.mockResolvedValue(undefined)
  })

  it('sends one CDP audit event per report', async () => {
    await run(buildSystemLogsRepository(mockInsertMany))

    expect(mockAudit).toHaveBeenCalledExactlyOnceWith({
      user: systemActor,
      event,
      context
    })
  })

  it('batch-inserts one system log per report', async () => {
    await run(buildSystemLogsRepository(mockInsertMany))

    expect(mockInsertMany).toHaveBeenCalledExactlyOnceWith([
      {
        createdAt: new Date('2025-06-01T12:00:00.000Z'),
        createdBy: systemActor,
        event,
        context
      }
    ])
  })
})

describe('auditReportCreate', () => {
  const params = {
    organisationNumber: toOrganisationNumber('500001'),
    registrationNumber: toRegistrationNumber('R25SR500010912PL'),
    accreditationNumber: ACCREDITATION_NUMBER,
    year: toYear(2025),
    cadence: CADENCE.quarterly,
    period: 1,
    submissionNumber: 1,
    reportId: 'rep-1',
    createdAt: '2025-06-01T10:00:00.000Z'
  }

  it('sends CDP audit event', async () => {
    await auditReportCreate(createMockRequest(), params)

    expect(mockAudit).toHaveBeenCalledWith({
      event: {
        category: 'waste-reporting',
        subCategory: 'reports',
        action: 'create'
      },
      context: params,
      user
    })
  })

  it('records system log', async () => {
    await auditReportCreate(createMockRequest(), params)

    await laggingStores.settled()
    const storedLog = await findStoredLog()
    expect(storedLog).toEqual({
      createdAt: new Date('2025-06-01T12:00:00.000Z'),
      createdBy: user,
      event: {
        category: 'waste-reporting',
        subCategory: 'reports',
        action: 'create'
      },
      context: params
    })
  })
})

describe('auditReportRequestResubmission', () => {
  const params = {
    organisationNumber: toOrganisationNumber('500001'),
    registrationNumber: toRegistrationNumber('R25SR500010912PL'),
    accreditationNumber: ACCREDITATION_NUMBER,
    year: toYear(2025),
    cadence: CADENCE.quarterly,
    period: 1,
    submissionNumber: 2,
    reportId: 'rep-1',
    resubmissionRequired: {
      operatorRequested: {
        requestedAt: '2025-06-01T12:00:00.000Z',
        requestedBy: { id: 'user-1', name: 'Alice', position: 'Officer' }
      }
    }
  }

  it('sends CDP audit event', async () => {
    await auditReportRequestResubmission(createMockRequest(), params)

    expect(mockAudit).toHaveBeenCalledWith({
      event: {
        category: 'waste-reporting',
        subCategory: 'reports',
        action: 'request-resubmission'
      },
      context: params,
      user
    })
  })

  it('records system log', async () => {
    await auditReportRequestResubmission(createMockRequest(), params)

    await laggingStores.settled()
    const storedLog = await findStoredLog()
    expect(storedLog).toEqual({
      createdAt: new Date('2025-06-01T12:00:00.000Z'),
      createdBy: user,
      event: {
        category: 'waste-reporting',
        subCategory: 'reports',
        action: 'request-resubmission'
      },
      context: params
    })
  })
})
