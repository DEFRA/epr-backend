import { createLaggingStores } from '#common/helpers/lagging-store.js'
import { describe, it, expect, vi } from 'vitest'
import { StatusCodes } from 'http-status-codes'
import { createTestServer } from './create-test-server.js'
import { createInMemoryOrganisationsRepository } from '#repositories/organisations/inmemory.js'
import { createOrganisationBuilders } from '#repositories/organisations/contract/test-data.js'
import { toSummaryLogFileId } from '#summary-logs/domain/ids.js'
import {
  buildSummaryLogRowStateEntry,
  DEFAULT_LEDGER_ID
} from '#waste-records/test-support.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { entraIdMockAuthTokens } from '#vite/helpers/create-entra-id-test-tokens.js'

const { buildOrganisation } = createOrganisationBuilders()

const { validToken } = entraIdMockAuthTokens

describe('createTestServer', () => {
  setupAuthContext()

  describe('return value', () => {
    it('returns a Hapi server instance', async () => {
      const server = await createTestServer()

      expect(server.inject).toBeTypeOf('function')
      expect(server.initialize).toBeTypeOf('function')
    })

    it('attaches loggerMocks to the server', async () => {
      const server = await createTestServer()

      expect(server.loggerMocks).toBeDefined()
      expect(server.loggerMocks.info).toBeTypeOf('function')
      expect(server.loggerMocks.error).toBeTypeOf('function')
      expect(server.loggerMocks.warn).toBeTypeOf('function')
    })
  })

  describe('default repositories', () => {
    it('provides default in-memory repositories when none specified', async () => {
      const server = await createTestServer()

      // Server should work - routes can access default repos
      const response = await server.inject({
        method: 'GET',
        url: '/organisations',
        headers: { Authorization: `Bearer ${validToken}` }
      })

      expect(response.statusCode).toBe(200)
      expect(JSON.parse(response.payload).items).toEqual([])
    })
  })

  describe('laggingStores', () => {
    it('makes its own lagging stores when given none', async () => {
      const server = await createTestServer()

      expect(server.laggingStores.timePassesBetweenRequests).toBeTypeOf(
        'function'
      )
    })

    it('uses the lagging stores it is given', async () => {
      const laggingStores = createLaggingStores()

      const server = await createTestServer({ laggingStores })

      expect(server.laggingStores).toBe(laggingStores)
    })

    it('holds the default row states repository, so a write stays unread until the test releases it', async () => {
      const server = await createTestServer()
      const { summaryLogRowStatesRepository } = server.app
      const fileId = toSummaryLogFileId('log-1')
      const read = () =>
        summaryLogRowStatesRepository.findWasteRecordStatesForSummaryLog(
          DEFAULT_LEDGER_ID,
          fileId
        )

      await summaryLogRowStatesRepository.upsertSummaryLogRowStates(
        DEFAULT_LEDGER_ID,
        [buildSummaryLogRowStateEntry()],
        fileId
      )
      expect(await read()).toEqual([])

      await server.laggingStores.settled()
      expect(await read()).toHaveLength(1)
    })
  })

  describe('repository overrides', () => {
    it('uses provided repository override', async () => {
      const laggingStores = createLaggingStores()
      const organisationAdministrationRepository =
        createInMemoryOrganisationsRepository([], laggingStores)()
      const org = buildOrganisation()
      await organisationAdministrationRepository.insert(org)
      await laggingStores.settled()

      const server = await createTestServer({
        repositories: { organisationAdministrationRepository }
      })

      const response = await server.inject({
        method: 'GET',
        url: `/v1/organisations/${org.id}`,
        headers: { Authorization: `Bearer ${validToken}` }
      })

      expect(response.statusCode).toBe(200)
      const result = JSON.parse(response.payload)
      expect(result.id).toBe(org.id)
    })

    it('supports mock repositories for behaviour verification', async () => {
      const mockOrg = {
        id: '6507f1f77bcf86cd79943901',
        name: 'Mock Org',
        organisationNumber: '500001',
        version: 1
      }
      const mockOrganisationsRepository = {
        findById: vi.fn().mockResolvedValue(mockOrg)
      }

      const server = await createTestServer({
        repositories: {
          organisationAdministrationRepository: mockOrganisationsRepository
        }
      })

      const response = await server.inject({
        method: 'GET',
        url: `/v1/organisations/${mockOrg.id}`,
        headers: { Authorization: `Bearer ${validToken}` }
      })

      expect(response.statusCode).toBe(200)
      expect(JSON.parse(response.payload)).toEqual({
        id: mockOrg.id,
        name: mockOrg.name,
        orgId: 500001,
        version: 1
      })
      expect(mockOrganisationsRepository.findById).toHaveBeenCalledWith(
        mockOrg.id
      )
    })
  })

  describe('feature flags via config option', () => {
    it('registers dev endpoints when devEndpoints is enabled through config', async () => {
      const server = await createTestServer({
        config: { featureFlags: { devEndpoints: true } }
      })

      const response = await server.inject({
        method: 'DELETE',
        url: '/v1/dev/organisations/506544'
      })

      expect(response.statusCode).not.toBe(StatusCodes.NOT_FOUND)
    })

    it('omits dev endpoints by default', async () => {
      const server = await createTestServer()

      const response = await server.inject({
        method: 'DELETE',
        url: '/v1/dev/organisations/506544'
      })

      expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    })
  })

  describe('logger mocks', () => {
    it('spies on request.logger methods during requests', async () => {
      const server = await createTestServer()

      await server.inject({
        method: 'GET',
        url: '/organisations',
        headers: { Authorization: `Bearer ${validToken}` }
      })

      expect(vi.isMockFunction(server.loggerMocks.info)).toBe(true)
    })
  })
})
