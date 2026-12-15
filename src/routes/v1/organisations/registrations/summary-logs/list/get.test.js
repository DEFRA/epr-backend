import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { toYear } from '#common/helpers/dates/year.js'
import { StatusCodes } from 'http-status-codes'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ObjectId } from 'mongodb'

import { createTestServer } from '#test/create-test-server.js'
import { asServiceMaintainer } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  createInMemoryOrganisationReadRepository,
  buildReadOrganisation,
  buildReadReprocessorRegistration,
  REPROCESSOR_NUMBER
} from '#organisation-read-model/test-support.js'
import {
  createInMemorySummaryLogsRepository,
  summaryLogFactory
} from '#summary-logs/test-support.js'
import { SUMMARY_LOG_STATUS } from '#domain/summary-logs/status.js'
import {
  toAccreditationNumber,
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { logger } from '#common/helpers/logging/logger.js'

const registrationNumber = toRegistrationNumber(REPROCESSOR_NUMBER)
const otherRegistrationNumber = toRegistrationNumber('R26ER5001180099PL')

const organisation = buildReadOrganisation({
  registrations: {
    [registrationNumber]: buildReadReprocessorRegistration(),
    [otherRegistrationNumber]: buildReadReprocessorRegistration()
  }
})

const organisationNumber = organisation.organisationNumber
const registrations = `/organisations/${organisation.organisationNumber}/registrations`
const url = `${registrations}/${REPROCESSOR_NUMBER}/summary-logs`
const year = toYear(2026)
const urlForYear = `${url}?year=${year}`

describe('GET /organisations/{organisationNumber}/registrations/{registrationNumber}/summary-logs', () => {
  setupAuthContext()

  let server
  let summaryLogsRepository

  beforeEach(async () => {
    const laggingStores = createLaggingStores()
    summaryLogsRepository =
      createInMemorySummaryLogsRepository(laggingStores)(logger)

    server = await createTestServer({
      laggingStores,
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          organisation
        ]),
        summaryLogsRepository: () => summaryLogsRepository
      }
    })

    await server.initialize()
  })

  afterEach(async () => {
    await server.stop()
  })

  const list = (path = urlForYear) =>
    server.inject({ method: 'GET', url: path, ...asServiceMaintainer() })

  describe('successful requests', () => {
    it('returns 200 with an empty array when no logs exist for the registration', async () => {
      const response = await list()

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(JSON.parse(response.payload)).toEqual({ summaryLogs: [] })
    })

    it('returns successful and failed logs for the registration, newest first', async () => {
      const submittedId = new ObjectId().toString()
      const failedId = new ObjectId().toString()

      await summaryLogsRepository.insert(
        submittedId,
        summaryLogFactory.submitted({
          organisationNumber,
          registrationNumber,
          year,
          submittedAt: '2026-02-01T10:00:00.000Z',
          createdAt: '2026-02-01T09:55:00.000Z',
          file: { name: 'january.xlsx' }
        })
      )

      await summaryLogsRepository.insert(
        failedId,
        summaryLogFactory.validationFailed({
          organisationNumber,
          registrationNumber,
          year,
          createdAt: '2026-02-02T11:00:00.000Z',
          file: { name: 'february.xlsx' }
        })
      )
      await server.laggingStores.settled()

      const response = await list()

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(JSON.parse(response.payload)).toEqual({
        summaryLogs: [
          {
            summaryLogId: failedId,
            filename: 'february.xlsx',
            uploadedAt: '2026-02-02T11:00:00.000Z',
            status: SUMMARY_LOG_STATUS.VALIDATION_FAILED,
            year,
            accreditationNumber: null
          },
          {
            summaryLogId: submittedId,
            filename: 'january.xlsx',
            uploadedAt: '2026-02-01T10:00:00.000Z',
            status: SUMMARY_LOG_STATUS.SUBMITTED,
            year,
            accreditationNumber: null
          }
        ]
      })
    })

    it('does not include the accreditation id', async () => {
      await summaryLogsRepository.insert(
        new ObjectId().toString(),
        summaryLogFactory.submitted({
          organisationNumber,
          registrationNumber,
          accreditationId: 'acc-1'
        })
      )
      await server.laggingStores.settled()

      const response = await list()

      const [row] = JSON.parse(response.payload).summaryLogs
      expect(row).not.toHaveProperty('accreditationId')
    })

    it('includes the accreditation number for an accredited log', async () => {
      await summaryLogsRepository.insert(
        new ObjectId().toString(),
        summaryLogFactory.submitted({
          organisationNumber,
          registrationNumber,
          accreditationId: 'acc-1',
          accreditationNumber: toAccreditationNumber('A26ER5001180001PL')
        })
      )
      await server.laggingStores.settled()

      const response = await list()

      const [row] = JSON.parse(response.payload).summaryLogs
      expect(row.accreditationNumber).toBe('A26ER5001180001PL')
    })

    it('returns only the logs for the year asked for', async () => {
      const ids = {}
      for (const logYear of [2025, 2026]) {
        ids[logYear] = new ObjectId().toString()
        await summaryLogsRepository.insert(
          ids[logYear],
          summaryLogFactory.submitted({
            organisationNumber,
            registrationNumber,
            year: toYear(logYear)
          })
        )
        await server.laggingStores.settled()
      }

      const response = await list(`${url}?year=2025`)

      expect(response.statusCode).toBe(StatusCodes.OK)
      const { summaryLogs } = JSON.parse(response.payload)
      expect(summaryLogs.map(({ summaryLogId }) => summaryLogId)).toEqual([
        ids[2025]
      ])
    })

    it('excludes intermediate statuses from the list', async () => {
      for (const build of [
        summaryLogFactory.preprocessing,
        summaryLogFactory.validating,
        summaryLogFactory.validated,
        summaryLogFactory.submitting
      ]) {
        await summaryLogsRepository.insert(
          new ObjectId().toString(),
          build({ organisationNumber, registrationNumber })
        )
        await server.laggingStores.settled()
      }

      const visibleId = new ObjectId().toString()
      await summaryLogsRepository.insert(
        visibleId,
        summaryLogFactory.submitted({
          organisationNumber,
          registrationNumber,
          submittedAt: '2026-03-01T10:00:00.000Z'
        })
      )
      await server.laggingStores.settled()

      const response = await list()

      expect(response.statusCode).toBe(StatusCodes.OK)
      const { summaryLogs } = JSON.parse(response.payload)
      expect(summaryLogs).toHaveLength(1)
      expect(summaryLogs[0].summaryLogId).toBe(visibleId)
      expect(summaryLogs[0].status).toBe(SUMMARY_LOG_STATUS.SUBMITTED)
    })

    it('does not leak logs from other organisations or registrations', async () => {
      const ownId = new ObjectId().toString()
      await summaryLogsRepository.insert(
        ownId,
        summaryLogFactory.submitted({
          organisationNumber,
          registrationNumber,
          submittedAt: '2026-04-01T10:00:00.000Z'
        })
      )

      await summaryLogsRepository.insert(
        new ObjectId().toString(),
        summaryLogFactory.submitted({
          organisationNumber: toOrganisationNumber('999999'),
          registrationNumber,
          submittedAt: '2026-04-02T10:00:00.000Z'
        })
      )

      await summaryLogsRepository.insert(
        new ObjectId().toString(),
        summaryLogFactory.submitted({
          organisationNumber,
          registrationNumber: otherRegistrationNumber,
          submittedAt: '2026-04-03T10:00:00.000Z'
        })
      )
      await server.laggingStores.settled()

      const response = await list()

      expect(response.statusCode).toBe(StatusCodes.OK)
      const { summaryLogs } = JSON.parse(response.payload)
      expect(summaryLogs).toHaveLength(1)
      expect(summaryLogs[0].summaryLogId).toBe(ownId)
    })

    it('uses createdAt for uploadedAt when submittedAt is absent (e.g. invalid/validation_failed)', async () => {
      const failedId = new ObjectId().toString()
      await summaryLogsRepository.insert(
        failedId,
        summaryLogFactory.invalid({
          organisationNumber,
          registrationNumber,
          createdAt: '2026-05-10T08:00:00.000Z'
        })
      )
      await server.laggingStores.settled()

      const response = await list()

      const row = JSON.parse(response.payload).summaryLogs.find(
        (r) => r.summaryLogId === failedId
      )
      expect(row.uploadedAt).toBe('2026-05-10T08:00:00.000Z')
      expect(row.status).toBe(SUMMARY_LOG_STATUS.INVALID)
    })
  })

  describe('error scenarios', () => {
    it('returns 404 for a registration the organisation does not hold', async () => {
      const response = await list(
        `${registrations}/R26ER9999999999PL/summary-logs?year=${year}`
      )

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 404 for an unknown organisation', async () => {
      const response = await list(
        `/organisations/999999/registrations/${REPROCESSOR_NUMBER}/summary-logs?year=${year}`
      )

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })

    it('returns 422 when the year is missing', async () => {
      const response = await list(url)

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it.each(['abc', '2026.5', '1999'])(
      'returns 422 for the year %s',
      async (invalidYear) => {
        const response = await list(`${url}?year=${invalidYear}`)

        expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      }
    )

    it('returns 500 when repository throws', async () => {
      vi.spyOn(summaryLogsRepository, 'findAll').mockRejectedValue(
        new Error('Simulated Database Failure')
      )

      const response = await list()

      expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    })
  })

  describe('authentication', () => {
    it('returns 401 when not authenticated', async () => {
      const response = await server.inject({
        method: 'GET',
        url: urlForYear
      })

      expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
    })

    it('returns 403 when user is not a service maintainer', async () => {
      const response = await server.inject({
        method: 'GET',
        url: urlForYear,
        ...asServiceMaintainer({ scope: ['standardUser'] })
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    })
  })
})
