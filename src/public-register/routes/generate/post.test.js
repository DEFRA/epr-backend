import { vi, beforeEach, describe, it, expect, onTestFinished } from 'vitest'
import { config } from '#root/config.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { createTestServer } from '#test/create-test-server.js'
import { StatusCodes } from 'http-status-codes'
import { testInvalidTokenScenarios } from '#vite/helpers/test-invalid-token-scenarios.js'
import { testOnlyServiceMaintainerCanAccess } from '#vite/helpers/test-invalid-roles-scenarios.js'
import {
  createInMemoryOrganisationReadRepository,
  buildReadApprovedOrganisation
} from '#organisation-read-model/test-support.js'
import { currentUtcYear, nextYear } from '#common/helpers/dates/year.js'
import { latestOpenYear } from '#common/helpers/dates/latest-open-year.js'
import { createInMemoryPublicRegisterRepository } from '#public-register/repository/inmemory.js'
import { publicRegisterGeneratePath } from '#public-register/routes/generate/post.js'
import { entraIdMockAuthTokens } from '#vite/helpers/create-entra-id-test-tokens.js'
import { emptyOrganisationReadRepository } from '#vite/helpers/organisation-read-model.js'

const mockAuditPublicRegisterGenerate = vi.fn()

vi.mock('#public-register/auditing.js', () => ({
  auditPublicRegisterGenerate: (...args) =>
    mockAuditPublicRegisterGenerate(...args)
}))

const { validToken, readOnlyMaintainerToken } = entraIdMockAuthTokens

/** @param {number | string} year */
const generateUrlFor = (year) =>
  publicRegisterGeneratePath.replace('{year}', String(year))

const generateUrl = generateUrlFor(currentUtcYear())

describe(`POST ${publicRegisterGeneratePath}`, () => {
  setupAuthContext()
  let server

  /** @param {import('#public-register/repository/port.js').PublicRegisterRepository} publicRegisterRepository - Public register repository*/
  let inMemoryPublicRegisterRepository

  beforeEach(async () => {
    mockAuditPublicRegisterGenerate.mockClear()
    inMemoryPublicRegisterRepository = createInMemoryPublicRegisterRepository()
    server = await createTestServer({
      repositories: {
        organisationReadRepository: createInMemoryOrganisationReadRepository([
          buildReadApprovedOrganisation({ year: currentUtcYear() })
        ]),
        publicRegisterRepository: inMemoryPublicRegisterRepository
      }
    })
  })

  describe('happy path', () => {
    const makeRequest = async () => {
      return server.inject({
        method: 'POST',
        url: generateUrl,
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })
    }

    it('returns 201 when public register is generated', async () => {
      const response = await makeRequest()

      expect(response.statusCode).toBe(StatusCodes.CREATED)

      const result = JSON.parse(response.payload)
      expect(result).toEqual(
        expect.objectContaining({
          status: 'generated',
          downloadUrl: expect.any(String),
          generatedAt: expect.any(String),
          expiresAt: expect.any(String)
        })
      )

      expect(mockAuditPublicRegisterGenerate).toHaveBeenCalledTimes(1)
      const [request, context] = mockAuditPublicRegisterGenerate.mock.calls[0]
      expect(request.auth.credentials.id).toBeDefined()
      expect(request.auth.credentials.email).toBeDefined()
      expect(request.auth.credentials.scope).toContain('admin.read')
      expect(context.url).toBe(result.downloadUrl)
      expect(context.expiresAt).toBe(result.expiresAt)
      expect(context.generatedAt).toBe(result.generatedAt)
      expect(context.year).toBe(currentUtcYear())
    })

    it('returns 201 for a read-only service maintainer', async () => {
      const response = await server.inject({
        method: 'POST',
        url: generateUrl,
        headers: {
          Authorization: `Bearer ${readOnlyMaintainerToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
    })
  })

  describe('year validation', () => {
    it.each([
      { name: 'not a year', url: generateUrlFor('latest') },
      {
        name: 'after the latest open year',
        url: generateUrlFor(latestOpenYear() + 1)
      }
    ])('returns 422 when the year is $name', async ({ url }) => {
      const response = await server.inject({
        method: 'POST',
        url,
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    })

    it('returns 201 for next year when the environment opens it early', async () => {
      config.set('openNextYear', true)
      onTestFinished(() => config.reset('openNextYear'))

      const response = await server.inject({
        method: 'POST',
        url: generateUrlFor(nextYear(currentUtcYear())),
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
    })
  })

  describe('error handling', () => {
    it('returns 500 when public register generation fails', async () => {
      const failingOrganisationReadRepository = () => ({
        ...emptyOrganisationReadRepository(),
        findAllInYear: async () => {
          throw new Error('Database error')
        }
      })

      server = await createTestServer({
        repositories: {
          organisationReadRepository: failingOrganisationReadRepository,
          publicRegisterRepository: inMemoryPublicRegisterRepository
        }
      })

      const response = await server.inject({
        method: 'POST',
        url: generateUrl,
        headers: {
          Authorization: `Bearer ${validToken}`
        }
      })

      expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
      const result = JSON.parse(response.payload)
      // Boom returns generic message in non-production mode
      expect(result.message).toBe('An internal server error occurred')
    })
  })

  testInvalidTokenScenarios({
    server: () => server,
    makeRequest: async () => {
      return {
        method: 'POST',
        url: generateUrl
      }
    }
  })

  testOnlyServiceMaintainerCanAccess({
    server: () => server,
    makeRequest: async () => {
      return {
        method: 'POST',
        url: generateUrl
      }
    },
    successStatus: StatusCodes.CREATED
  })
})
