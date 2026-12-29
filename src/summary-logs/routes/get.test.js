import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { toYear } from '#common/helpers/dates/year.js'
import { StatusCodes } from 'http-status-codes'
import { ObjectId } from 'mongodb'
import {
  LOGGING_EVENT_ACTIONS,
  LOGGING_EVENT_CATEGORIES
} from '#common/enums/index.js'
import { SUMMARY_LOG_STATUS } from '#summary-logs/domain/status.js'
import {
  reprocessor,
  createInMemoryOrganisationReadRepository,
  buildReadOrganisationWithNumbersOf
} from '#organisation-read-model/test-support.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import {
  createInMemorySummaryLogsRepository,
  buildAffectedLaterYearRows,
  buildPreviousYearCorrectionsAfterDeadline,
  summaryLogFactory,
  seedSummaryLog,
  seedSummaryLogUpdate
} from '#summary-logs/test-support.js'
import { createMockLogger } from '#test/mock-logger.js'
import { createTestServer } from '#test/create-test-server.js'
import { asOperator } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { toSummaryLogId } from '#summary-logs/domain/ids.js'

const { buildOrganisation } = createOrganisationBuilders()
describe('GET /organisations/{organisationNumber}/registrations/{registrationNumber}/summary-logs/{summaryLogId}', () => {
  setupAuthContext()

  const registration = reprocessor()
  const organisation = buildOrganisation({ registrations: [registration] })
  const numbers = {
    organisationNumber: organisation.organisationNumber,
    registrationNumber: registration.registrationNumber
  }
  const summaryLogId = toSummaryLogId(new ObjectId().toString())

  const createServer = async () => {
    const laggingStores = createLaggingStores()
    const summaryLogsRepositoryFactory =
      createInMemorySummaryLogsRepository(laggingStores)
    const summaryLogsRepository =
      summaryLogsRepositoryFactory(createMockLogger())

    const server = await createTestServer({
      laggingStores,
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          buildReadOrganisationWithNumbersOf(organisation)
        ]),
        summaryLogsRepository: summaryLogsRepositoryFactory
      }
    })

    return { server, summaryLogsRepository }
  }

  const makeRequest = (server) =>
    server.inject({
      method: 'GET',
      url: `/organisations/${organisation.organisationNumber}/registrations/${registration.registrationNumber}/summary-logs/${summaryLogId}`,
      ...asOperator()
    })

  describe('when summary log does not exist', () => {
    it('returns OK with default preprocessing status', async () => {
      const { server } = await createServer()

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload.status).toBe(SUMMARY_LOG_STATUS.PREPROCESSING)
    })
  })

  describe('logging', () => {
    it('logs a structured info event when a summary log is found', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validated(numbers)
      )
      await server.laggingStores.settled()

      await makeRequest(server)

      expect(server.loggerMocks.info).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `Summary log status retrieved: summaryLogId=${summaryLogId}`,
          event: {
            category: LOGGING_EVENT_CATEGORIES.SERVER,
            action: LOGGING_EVENT_ACTIONS.REQUEST_SUCCESS,
            reference: summaryLogId
          }
        })
      )
    })
  })

  describe('status in response', () => {
    it('returns the summary log status', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validated({
          ...numbers,
          meta: { PROCESSING_TYPE: 'EXPORTER' }
        })
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload.status).toBe(SUMMARY_LOG_STATUS.VALIDATED)
    })
  })

  describe('loads in response', () => {
    const createLoads = () => ({
      added: {
        valid: { count: 5, rowIds: ['1', '2', '3', '4', '5'] },
        invalid: { count: 0, rowIds: [] },
        included: { count: 5, rowIds: ['1', '2', '3', '4', '5'] },
        excluded: { count: 0, rowIds: [] }
      },
      adjusted: {
        valid: { count: 2, rowIds: ['6', '7'] },
        invalid: { count: 1, rowIds: ['8'] },
        included: { count: 2, rowIds: ['6', '7'] },
        excluded: { count: 1, rowIds: ['8'] }
      },
      unchanged: {
        valid: { count: 10, rowIds: [] },
        invalid: { count: 0, rowIds: [] },
        included: { count: 10, rowIds: [] },
        excluded: { count: 0, rowIds: [] }
      }
    })

    it('includes loads when present', async () => {
      const { server, summaryLogsRepository } = await createServer()
      const loads = createLoads()
      await seedSummaryLog(
        summaryLogsRepository,
        summaryLogId,
        summaryLogFactory.validated({
          ...numbers,
          meta: { PROCESSING_TYPE: 'EXPORTER' }
        })
      )
      await seedSummaryLogUpdate(summaryLogsRepository, summaryLogId, 1, {
        loads
      })

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload.loads).toEqual(loads)
    })

    it('does not include loads when absent', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validated({
          ...numbers,
          meta: { PROCESSING_TYPE: 'EXPORTER' }
        })
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload).not.toHaveProperty('loads')
    })
  })

  describe('previous-year corrections after the deadline in response', () => {
    it('includes the rows validation found correcting a previous-year row', async () => {
      const { server, summaryLogsRepository } = await createServer()
      const previousYearCorrectionsAfterDeadline =
        buildPreviousYearCorrectionsAfterDeadline()
      await seedSummaryLog(
        summaryLogsRepository,
        summaryLogId,
        summaryLogFactory.validated({
          ...numbers,
          meta: { PROCESSING_TYPE: 'EXPORTER' }
        })
      )
      await seedSummaryLogUpdate(summaryLogsRepository, summaryLogId, 1, {
        previousYearCorrectionsAfterDeadline
      })

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload.previousYearCorrectionsAfterDeadline).toEqual(
        previousYearCorrectionsAfterDeadline
      )
    })
  })

  describe('affected later-year rows in response', () => {
    it('includes the later-year rows validation found affected', async () => {
      const { server, summaryLogsRepository } = await createServer()
      const affectedLaterYearRows = buildAffectedLaterYearRows()
      await seedSummaryLog(
        summaryLogsRepository,
        summaryLogId,
        summaryLogFactory.validated({
          ...numbers,
          meta: { PROCESSING_TYPE: 'EXPORTER' }
        })
      )
      await seedSummaryLogUpdate(summaryLogsRepository, summaryLogId, 1, {
        affectedLaterYearRows
      })

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload.affectedLaterYearRows).toEqual(affectedLaterYearRows)
    })

    it('leaves them out when validation did not look for them', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validated({
          ...numbers,
          meta: { PROCESSING_TYPE: 'EXPORTER' }
        })
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload).not.toHaveProperty('affectedLaterYearRows')
    })
  })

  describe('meta fields in response', () => {
    it('includes processingType and material when meta exists', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await seedSummaryLog(
        summaryLogsRepository,
        summaryLogId,
        summaryLogFactory.validated(numbers)
      )
      await seedSummaryLogUpdate(summaryLogsRepository, summaryLogId, 1, {
        meta: {
          PROCESSING_TYPE: 'REPROCESSOR_INPUT',
          MATERIAL: 'Paper_and_board'
        }
      })

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload.processingType).toBe('REPROCESSOR_INPUT')
      expect(payload.material).toBe('Paper_and_board')
    })

    it('includes accreditationNumber when present in meta', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await seedSummaryLog(
        summaryLogsRepository,
        summaryLogId,
        summaryLogFactory.validated(numbers)
      )
      await seedSummaryLogUpdate(summaryLogsRepository, summaryLogId, 1, {
        meta: {
          PROCESSING_TYPE: 'EXPORTER',
          MATERIAL: 'Aluminium',
          ACCREDITATION_NUMBER: '87654321'
        }
      })

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload.accreditationNumber).toBe('87654321')
    })

    it('does not include accreditationNumber when missing from meta', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await seedSummaryLog(
        summaryLogsRepository,
        summaryLogId,
        summaryLogFactory.validated(numbers)
      )
      await seedSummaryLogUpdate(summaryLogsRepository, summaryLogId, 1, {
        meta: {
          PROCESSING_TYPE: 'REPROCESSOR_OUTPUT',
          MATERIAL: 'Glass'
        }
      })

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload).not.toHaveProperty('accreditationNumber')
    })

    it('does not include meta fields when meta is absent', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.preprocessing(numbers)
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload).not.toHaveProperty('processingType')
      expect(payload).not.toHaveProperty('material')
      expect(payload).not.toHaveProperty('accreditationNumber')
    })

    it('omits null meta values from response', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await seedSummaryLog(
        summaryLogsRepository,
        summaryLogId,
        summaryLogFactory.invalid(numbers)
      )
      // Raw storage can hold null meta values; the response must omit them.
      /** @type {Record<string, unknown>} */
      const dirtyMeta = {
        PROCESSING_TYPE: null,
        MATERIAL: null,
        ACCREDITATION_NUMBER: null
      }
      await seedSummaryLogUpdate(summaryLogsRepository, summaryLogId, 1, {
        meta: dirtyMeta
      })

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload).not.toHaveProperty('processingType')
      expect(payload).not.toHaveProperty('material')
      expect(payload).not.toHaveProperty('accreditationNumber')
    })
  })

  describe('year in response', () => {
    it('includes year but not the accreditation id', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validated({
          ...numbers,
          year: toYear(2026),
          accreditationId: 'acc-1',
          meta: { PROCESSING_TYPE: 'EXPORTER' }
        })
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const payload = JSON.parse(response.payload)
      expect(payload.year).toBe(2026)
      expect(payload).not.toHaveProperty('accreditationId')
    })
  })

  describe('validation_failed status in response', () => {
    it('returns OK', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validationFailed(numbers)
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
    })

    it('returns validation_failed status', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validationFailed(numbers)
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      const payload = JSON.parse(response.payload)
      expect(payload.status).toBe(SUMMARY_LOG_STATUS.VALIDATION_FAILED)
    })

    it('does not include loads for validation_failed status', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validationFailed(numbers)
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      const payload = JSON.parse(response.payload)
      expect(payload.loads).toBeUndefined()
    })

    it('does not include accreditationNumber for validation_failed status', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.validationFailed(numbers)
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      const payload = JSON.parse(response.payload)
      expect(payload.accreditationNumber).toBeUndefined()
    })
  })

  describe('submission_failed status in response', () => {
    it('returns OK', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.submissionFailed(numbers)
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      expect(response.statusCode).toBe(StatusCodes.OK)
    })

    it('returns submission_failed status', async () => {
      const { server, summaryLogsRepository } = await createServer()
      await summaryLogsRepository.insert(
        summaryLogId,
        summaryLogFactory.submissionFailed(numbers)
      )
      await server.laggingStores.settled()

      const response = await makeRequest(server)

      const payload = JSON.parse(response.payload)
      expect(payload.status).toBe(SUMMARY_LOG_STATUS.SUBMISSION_FAILED)
    })
  })
})
