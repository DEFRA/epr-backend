import { createLaggingStores } from '#common/helpers/lagging-store.js'
import assert from 'node:assert'
import { randomUUID } from 'node:crypto'

import { StatusCodes } from 'http-status-codes'

import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/event.js'
import {
  NO_PRIOR_SUBMISSION,
  SUMMARY_LOG_STATUS,
  transitionStatus
} from '#summary-logs/domain/status.js'
import {
  PROCESSING_TYPES,
  SUMMARY_LOG_META_FIELDS
} from '#summary-logs/domain/meta-fields.js'
import { toAccreditationNumber } from '#domain/organisations/numbers.js'
import {
  accreditationsByYear,
  buildReadAccreditation,
  buildReadOrganisation,
  buildReadOrganisationWithNumbersOf,
  buildReadReprocessorRegistration,
  createInMemoryOrganisationReadRepository,
  reprocessor
} from '#organisation-read-model/test-support.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import {
  buildSummaryLogCommit,
  buildSummaryLogCommitFor,
  summaryLogFactory,
  createInMemorySummaryLogsRepository,
  seedSummaryLog,
  seedSummaryLogUpdate
} from '#summary-logs/test-support.js'
import { currentUtcYear } from '#common/helpers/dates/year.js'

/** @import { SummaryLogsRepository } from '#summary-logs/repository/port.js' */
import { createMockLogger } from '#test/mock-logger.js'
import { createTestServer } from '#test/create-test-server.js'
import { asOperator } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { keepTheClockIn2026 } from '../clock-test-helpers.js'

const { buildOrganisation } = createOrganisationBuilders()

const mockAuditSummaryLogSubmit = vi.fn()
const mockRecordStatusTransition = vi.fn()

vi.mock('#summary-logs/auditing/summary-logs.js', () => ({
  auditSummaryLogSubmit: (...args) => mockAuditSummaryLogSubmit(...args)
}))

vi.mock('#summary-logs/application/metrics.js', () => ({
  summaryLogMetrics: {
    recordStatusTransition: (...args) => mockRecordStatusTransition(...args)
  }
}))

/**
 * @param {SummaryLogsRepository} repository
 * @param {string} id
 * @param {Record<string, unknown>} [overrides]
 */
const seedValidatingSummaryLog = (repository, id, overrides = {}) =>
  seedSummaryLog(repository, id, summaryLogFactory.validating(overrides))

/**
 * @param {SummaryLogsRepository} repository
 * @param {string} id
 * @param {Record<string, unknown>} [overrides]
 * @param {import('#summary-logs/domain/commit.js').SummaryLogCommit | null} [commit] - `null` for a log validated before commits were saved
 */
const seedValidatedSummaryLog = async (
  repository,
  id,
  overrides = {},
  commit = buildSummaryLogCommit()
) => {
  const inserted = await seedValidatingSummaryLog(repository, id, {
    meta: {
      [SUMMARY_LOG_META_FIELDS.PROCESSING_TYPE]:
        PROCESSING_TYPES.REPROCESSOR_INPUT
    },
    ...overrides
  })
  return seedSummaryLogUpdate(repository, id, inserted.version, {
    ...transitionStatus(inserted.summaryLog, SUMMARY_LOG_STATUS.VALIDATED),
    ...(commit && { commit })
  })
}

/**
 * @param {SummaryLogsRepository} repository
 * @param {string} id
 * @param {Record<string, unknown>} [overrides]
 */
const seedSubmittedSummaryLog = (repository, id, overrides = {}) =>
  seedSummaryLog(repository, id, summaryLogFactory.submitted(overrides))

describe('POST /organisations/{organisationNumber}/registrations/{registrationNumber}/summary-logs/{summaryLogId}/submit', () => {
  keepTheClockIn2026()

  setupAuthContext()
  let server
  let summaryLogsRepository
  let summaryLogsWorker
  let organisationReadRepository

  /**
   * A registration of its own, so no test sees another's summary logs.
   */
  const servedRegistration = () => {
    const registration = reprocessor()
    const organisation = buildOrganisation({ registrations: [registration] })
    organisationReadRepository = createInMemoryOrganisationReadRepository([
      buildReadOrganisationWithNumbersOf(organisation)
    ])()
    const { registrationNumber } = registration
    assert(registrationNumber)
    const numbers = {
      organisationNumber: organisation.organisationNumber,
      registrationNumber
    }
    const summaryLogs = `/organisations/${organisation.organisationNumber}/registrations/${registrationNumber}/summary-logs`
    return {
      numbers,
      ...numbers,
      summaryLogs,
      /** @param {string} summaryLogId */
      submitUrl: (summaryLogId) => `${summaryLogs}/${summaryLogId}/submit`
    }
  }

  beforeAll(async () => {
    const laggingStores = createLaggingStores()
    const summaryLogsRepositoryFactory =
      createInMemorySummaryLogsRepository(laggingStores)
    summaryLogsRepository = summaryLogsRepositoryFactory(createMockLogger())

    summaryLogsWorker = {
      submit: vi.fn().mockResolvedValue(undefined)
    }

    server = await createTestServer({
      laggingStores,
      repositories: {
        summaryLogsRepository: summaryLogsRepositoryFactory,
        organisationReadRepository: () => organisationReadRepository
      },
      workers: {
        summaryLogsWorker
      }
    })
  })

  beforeEach(() => {
    summaryLogsWorker.submit.mockResolvedValue(undefined)
  })

  afterEach(() => {
    server.loggerMocks.info.mockClear()
    server.loggerMocks.error.mockClear()
    server.loggerMocks.warn.mockClear()
    mockAuditSummaryLogSubmit.mockClear()
    mockRecordStatusTransition.mockClear()

    vi.resetAllMocks()
  })

  afterAll(async () => {
    await server.stop()
  })

  it('transitions a validated summary log to submitting and records its side-effects', async () => {
    const {
      numbers,
      organisationNumber,
      registrationNumber,
      summaryLogs,
      submitUrl
    } = servedRegistration()
    const summaryLogId = randomUUID()

    const validated = await seedValidatedSummaryLog(
      summaryLogsRepository,
      summaryLogId,
      {
        ...numbers,
        validatedAgainstSummaryLogId: NO_PRIOR_SUBMISSION,
        meta: {
          [SUMMARY_LOG_META_FIELDS.PROCESSING_TYPE]:
            PROCESSING_TYPES.REPROCESSOR_INPUT
        }
      }
    )

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(JSON.parse(response.payload)).toEqual({ status: 'submitting' })
    expect(response.headers.location).toBe(`${summaryLogs}/${summaryLogId}`)

    const stored = await summaryLogsRepository.findById(
      summaryLogId,
      validated.version + 1
    )
    expect(stored.summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMITTING)
    expect(stored.summaryLog.submittedAt).toEqual(expect.any(String))

    expect(summaryLogsWorker.submit).toHaveBeenCalledWith(
      summaryLogId,
      validated.version + 1,
      expect.objectContaining({
        auth: expect.objectContaining({
          credentials: expect.objectContaining({
            id: 'test-user-id',
            email: 'test@example.com'
          })
        })
      })
    )
    expect(mockAuditSummaryLogSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        auth: expect.objectContaining({
          credentials: expect.objectContaining({
            id: 'test-user-id',
            email: 'test@example.com'
          })
        })
      }),
      {
        summaryLogId,
        organisationNumber,
        registrationNumber,
        accreditationNumber: null
      }
    )
    expect(mockRecordStatusTransition).toHaveBeenCalledWith({
      status: SUMMARY_LOG_STATUS.SUBMITTING,
      processingType: PROCESSING_TYPES.REPROCESSOR_INPUT
    })
    expect(server.loggerMocks.info).toHaveBeenCalledWith({
      message: `Summary log submission initiated: summaryLogId=${summaryLogId}, organisationNumber=${organisationNumber}, registrationNumber=${registrationNumber}`,
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
        reference: summaryLogId
      }
    })
  })

  it('submits when the preview baseline still matches the latest submitted log', async () => {
    const { numbers, submitUrl } = servedRegistration()
    const baselineId = randomUUID()
    const summaryLogId = randomUUID()

    await seedSubmittedSummaryLog(summaryLogsRepository, baselineId, numbers)
    const validated = await seedValidatedSummaryLog(
      summaryLogsRepository,
      summaryLogId,
      {
        ...numbers,
        validatedAgainstSummaryLogId: baselineId
      }
    )

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)

    const stored = await summaryLogsRepository.findById(
      summaryLogId,
      validated.version + 1
    )
    expect(stored.summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUBMITTING)
  })

  it('returns 404 when the summary log does not exist', async () => {
    const { submitUrl } = servedRegistration()
    const summaryLogId = randomUUID()

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(JSON.parse(response.payload).message).toBe(
      `Summary log with id ${summaryLogId} not found`
    )
  })

  it('returns 409 and leaves the log untouched when it is not yet validated', async () => {
    const { numbers, submitUrl } = servedRegistration()
    const summaryLogId = randomUUID()

    await seedValidatingSummaryLog(summaryLogsRepository, summaryLogId, numbers)

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(JSON.parse(response.payload).message).toBe(
      `Summary log must be validated before submission. Current status: ${SUMMARY_LOG_STATUS.VALIDATING}`
    )

    await server.laggingStores.settled()
    const stored = await summaryLogsRepository.findById(summaryLogId)
    expect(stored.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATING)
  })

  it('audits an accredited submission by its accreditation number', async () => {
    const { numbers, organisationNumber, registrationNumber, submitUrl } =
      servedRegistration()
    const accreditationNumber = toAccreditationNumber('A27SR500030912PA')
    const summaryLogId = randomUUID()
    organisationReadRepository = createInMemoryOrganisationReadRepository([
      buildReadOrganisation({
        organisationNumber,
        registrations: {
          [registrationNumber]: buildReadReprocessorRegistration({
            accreditations: accreditationsByYear(
              buildReadAccreditation({
                year: currentUtcYear(),
                accreditationNumber
              })
            )
          })
        }
      })
    ])()
    const accredited = {
      ...numbers,
      accreditationId: randomUUID(),
      accreditationNumber,
      validatedAgainstSummaryLogId: NO_PRIOR_SUBMISSION
    }

    await seedValidatedSummaryLog(
      summaryLogsRepository,
      summaryLogId,
      accredited,
      await buildSummaryLogCommitFor(organisationReadRepository, {
        ...accredited,
        year: currentUtcYear()
      })
    )

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(mockAuditSummaryLogSubmit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organisationNumber,
        registrationNumber,
        accreditationNumber
      })
    )
  })

  it('returns 409 without auditing or recording a metric when another submission is in progress', async () => {
    const { numbers, submitUrl } = servedRegistration()
    const inProgressId = randomUUID()
    const summaryLogId = randomUUID()

    await seedValidatedSummaryLog(summaryLogsRepository, inProgressId, numbers)
    await summaryLogsRepository.transitionToSubmittingExclusive(inProgressId)

    await seedValidatedSummaryLog(summaryLogsRepository, summaryLogId, numbers)

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(JSON.parse(response.payload).message).toBe(
      'Another submission is in progress. Please try again.'
    )

    await server.laggingStores.settled()
    const stored = await summaryLogsRepository.findById(summaryLogId)
    expect(stored.summaryLog.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)

    expect(mockAuditSummaryLogSubmit).not.toHaveBeenCalled()
    expect(mockRecordStatusTransition).not.toHaveBeenCalled()
  })

  it('supersedes the log and returns 409 when the preview is stale', async () => {
    const { numbers, submitUrl } = servedRegistration()
    const newerSubmittedId = randomUUID()
    const staleBaselineId = randomUUID()
    const summaryLogId = randomUUID()

    await seedSubmittedSummaryLog(
      summaryLogsRepository,
      newerSubmittedId,
      numbers
    )
    const validated = await seedValidatedSummaryLog(
      summaryLogsRepository,
      summaryLogId,
      {
        ...numbers,
        validatedAgainstSummaryLogId: staleBaselineId,
        meta: {
          [SUMMARY_LOG_META_FIELDS.PROCESSING_TYPE]: PROCESSING_TYPES.EXPORTER
        }
      }
    )

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(JSON.parse(response.payload)).toMatchObject({
      message:
        'This summary log can no longer be submitted as validated. Please re-upload.',
      reason: 'newer_submission'
    })

    const stored = await summaryLogsRepository.findById(
      summaryLogId,
      validated.version + 2
    )
    expect(stored.summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUPERSEDED)
    expect(stored.summaryLog.expiresAt).toBeInstanceOf(Date)

    expect(mockRecordStatusTransition).toHaveBeenCalledWith({
      status: SUMMARY_LOG_STATUS.SUPERSEDED,
      processingType: PROCESSING_TYPES.EXPORTER,
      reason: 'newer_submission'
    })
    expect(mockAuditSummaryLogSubmit).not.toHaveBeenCalled()
  })

  it('supersedes the log and returns 409 when it was validated before its commit was saved', async () => {
    const { numbers, submitUrl } = servedRegistration()
    const summaryLogId = randomUUID()

    const validated = await seedValidatedSummaryLog(
      summaryLogsRepository,
      summaryLogId,
      { ...numbers, validatedAgainstSummaryLogId: NO_PRIOR_SUBMISSION },
      null
    )

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(JSON.parse(response.payload)).toMatchObject({
      message:
        'This summary log can no longer be submitted as validated. Please re-upload.',
      reason: 'no_commit'
    })
    const stored = await summaryLogsRepository.findById(
      summaryLogId,
      validated.version + 2
    )
    expect(stored.summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUPERSEDED)
    expect(summaryLogsWorker.submit).not.toHaveBeenCalled()
    expect(mockRecordStatusTransition).toHaveBeenCalledWith(
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.SUPERSEDED,
        reason: 'no_commit'
      })
    )
  })

  it('supersedes the log and returns 409 when its accreditation or overseas sites changed since validation', async () => {
    const { numbers, submitUrl } = servedRegistration()
    const summaryLogId = randomUUID()

    const validated = await seedValidatedSummaryLog(
      summaryLogsRepository,
      summaryLogId,
      { ...numbers, validatedAgainstSummaryLogId: NO_PRIOR_SUBMISSION },
      buildSummaryLogCommit({ contextHash: 'f'.repeat(64) })
    )

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(JSON.parse(response.payload)).toMatchObject({
      message:
        'This summary log can no longer be submitted as validated. Please re-upload.',
      reason: 'context_changed'
    })
    const stored = await summaryLogsRepository.findById(
      summaryLogId,
      validated.version + 2
    )
    expect(stored.summaryLog.status).toBe(SUMMARY_LOG_STATUS.SUPERSEDED)
    expect(summaryLogsWorker.submit).not.toHaveBeenCalled()
    expect(mockRecordStatusTransition).toHaveBeenCalledWith(
      expect.objectContaining({
        status: SUMMARY_LOG_STATUS.SUPERSEDED,
        reason: 'context_changed'
      })
    )
  })

  it('returns 500 and logs the failure when the submission worker throws a non-Boom error', async () => {
    const { numbers, submitUrl } = servedRegistration()
    const summaryLogId = randomUUID()

    await seedValidatedSummaryLog(summaryLogsRepository, summaryLogId, numbers)

    const testError = new Error('Unexpected error')
    summaryLogsWorker.submit.mockRejectedValue(testError)

    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})

    const response = await server.inject({
      method: 'POST',
      url: submitUrl(summaryLogId),
      ...asOperator()
    })

    consoleErrorSpy.mockRestore()

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    expect(server.loggerMocks.error).toHaveBeenCalledWith({
      err: testError,
      message: 'Failure submitting summary log',
      event: {
        category: LOGGING_EVENT_CATEGORIES.SERVER,
        action: LOGGING_EVENT_ACTIONS.RESPONSE_FAILURE
      },
      http: {
        response: {
          status_code: StatusCodes.INTERNAL_SERVER_ERROR
        }
      }
    })
  })
})
