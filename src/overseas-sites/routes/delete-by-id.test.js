import { StatusCodes } from 'http-status-codes'
import {
  vi,
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach
} from 'vitest'

import { createInMemoryOverseasSitesRepository } from '#overseas-sites/repository/inmemory.plugin.js'
import { buildOverseasSite } from '#overseas-sites/repository/contract/test-data.js'
import { createTestServer } from '#test/create-test-server.js'
import { asServiceMaintainer, asOperator } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { overseasSiteDeletePath } from './delete-by-id.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

const mockCdpAuditing = vi.fn()

vi.mock('@defra/cdp-auditing', () => ({
  audit: (...args) => mockCdpAuditing(...args)
}))

describe(`${overseasSiteDeletePath} route`, () => {
  setupAuthContext()

  describe('when feature flag is enabled', () => {
    let server
    let overseasSitesRepository

    beforeAll(async () => {
      const laggingStores = createLaggingStores()
      overseasSitesRepository = createInMemoryOverseasSitesRepository(
        [],
        laggingStores
      )()
      vi.spyOn(overseasSitesRepository, 'remove')

      server = await createTestServer({
        laggingStores,
        repositories: {
          overseasSitesRepository: () => overseasSitesRepository
        }
      })
    })

    afterEach(() => {
      vi.clearAllMocks()
    })

    afterAll(async () => {
      await server.stop()
    })

    describe('successful requests', () => {
      it('returns 204 when site is deleted', async () => {
        const created =
          await overseasSitesRepository.create(buildOverseasSite())

        const response = await server.inject({
          method: 'DELETE',
          url: `/v1/overseas-sites/${created.id}`,
          ...asServiceMaintainer()
        })

        expect(response.statusCode).toBe(StatusCodes.NO_CONTENT)
      })

      it('removes the site from the repository', async () => {
        const created =
          await overseasSitesRepository.create(buildOverseasSite())

        await server.inject({
          method: 'DELETE',
          url: `/v1/overseas-sites/${created.id}`,
          ...asServiceMaintainer()
        })

        await server.laggingStores.timePassesBetweenRequests()
        const found = await overseasSitesRepository.findById(created.id)
        expect(found).toBeNull()
      })

      it('records audit event for site deletion', async () => {
        const created =
          await overseasSitesRepository.create(buildOverseasSite())

        const response = await server.inject({
          method: 'DELETE',
          url: `/v1/overseas-sites/${created.id}`,
          ...asServiceMaintainer()
        })

        expect(response.statusCode).toBe(StatusCodes.NO_CONTENT)

        expect(mockCdpAuditing).toHaveBeenCalledWith(
          expect.objectContaining({
            event: {
              category: 'entity',
              subCategory: 'overseas-sites',
              action: 'delete'
            },
            context: expect.objectContaining({
              siteId: created.id,
              site: expect.objectContaining({ name: created.name })
            })
          })
        )
      })
    })

    describe('not found', () => {
      it('returns 404 when site does not exist', async () => {
        const response = await server.inject({
          method: 'DELETE',
          url: '/v1/overseas-sites/aaaaaaaaaaaaaaaaaaaaaaaa',
          ...asServiceMaintainer()
        })

        expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
      })
    })

    describe('authorisation', () => {
      it('returns 401 when not authenticated', async () => {
        const response = await server.inject({
          method: 'DELETE',
          url: '/v1/overseas-sites/aaaaaaaaaaaaaaaaaaaaaaaa'
        })

        expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
      })

      it('returns 403 when authenticated as standard user', async () => {
        const response = await server.inject({
          method: 'DELETE',
          url: '/v1/overseas-sites/aaaaaaaaaaaaaaaaaaaaaaaa',
          ...asOperator()
        })

        expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      })
    })

    describe('error handling', () => {
      it('re-throws Boom errors from repository', async () => {
        const created =
          await overseasSitesRepository.create(buildOverseasSite())

        const Boom = await import('@hapi/boom')
        overseasSitesRepository.remove.mockRejectedValueOnce(
          Boom.default.badRequest('Invalid ID')
        )

        const response = await server.inject({
          method: 'DELETE',
          url: `/v1/overseas-sites/${created.id}`,
          ...asServiceMaintainer()
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      })

      it('returns 500 for unexpected errors', async () => {
        const created =
          await overseasSitesRepository.create(buildOverseasSite())

        overseasSitesRepository.remove.mockRejectedValueOnce(
          new Error('Database connection failed')
        )

        const response = await server.inject({
          method: 'DELETE',
          url: `/v1/overseas-sites/${created.id}`,
          ...asServiceMaintainer()
        })

        expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
      })
    })
  })
})
