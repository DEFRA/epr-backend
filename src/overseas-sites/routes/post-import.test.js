import Boom from '@hapi/boom'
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

import { createInMemoryOrsImportsRepository } from '#overseas-sites/imports/repository/inmemory.js'
import { createInMemoryUploadsRepository } from '#adapters/repositories/uploads/inmemory.js'
import { ORS_IMPORT_STATUS } from '#overseas-sites/domain/import-status.js'
import { config } from '#root/config.js'
import { createTestServer } from '#test/create-test-server.js'
import { asServiceMaintainer, asOperator } from '#test/inject-auth.js'
import { signedCallback } from '#test/upload-callback.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { orsImportCreatePath } from './post-import.js'
import { createLaggingStores } from '#common/helpers/lagging-store.js'

const mockCdpAuditing = vi.fn()

vi.mock('@defra/cdp-auditing', () => ({
  audit: (...args) => mockCdpAuditing(...args)
}))

describe(`${orsImportCreatePath} route`, () => {
  setupAuthContext()

  describe('when feature flag is enabled', () => {
    let server
    let orsImportsRepository
    let uploadsRepository
    let originalInitiateOrsImport

    beforeAll(async () => {
      const laggingStores = createLaggingStores()
      const factory = createInMemoryOrsImportsRepository(laggingStores)
      orsImportsRepository = factory()

      uploadsRepository = createInMemoryUploadsRepository()
      originalInitiateOrsImport = uploadsRepository.initiateOrsImport

      server = await createTestServer({
        laggingStores,
        repositories: {
          orsImportsRepository: () => orsImportsRepository,
          uploadsRepository
        }
      })
    })

    afterEach(() => {
      uploadsRepository.initiateOrsImport = originalInitiateOrsImport
      uploadsRepository.orsInitiateCalls.length = 0
    })

    afterAll(async () => {
      await server.stop()
    })

    describe('successful requests', () => {
      it('returns 201 with import ID, status and upload details', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {
            redirectUrl: 'https://admin.test/overseas-sites/upload'
          }
        })

        expect(response.statusCode).toBe(StatusCodes.CREATED)

        const body = JSON.parse(response.payload)
        expect(body.id).toBeDefined()
        expect(body.uploadId).toBeDefined()
        expect(body.status).toBe(ORS_IMPORT_STATUS.PREPROCESSING)
        expect(body.uploadUrl).toContain('upload-and-scan')
        expect(body.uploadUrl).toContain(body.uploadId)
        expect(body.statusUrl).toContain('status')
      })

      it('creates an import record in the repository', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {
            redirectUrl: 'https://admin.test/overseas-sites/upload'
          }
        })

        const body = JSON.parse(response.payload)
        await server.laggingStores.timePassesBetweenRequests()
        const stored = await orsImportsRepository.findById(body.id)

        expect(stored).not.toBeNull()
        expect(stored.status).toBe(ORS_IMPORT_STATUS.PREPROCESSING)
        expect(stored.files).toEqual([])
      })

      it('stores the initiating user on the import record', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {
            redirectUrl: 'https://admin.test/overseas-sites/upload'
          }
        })

        const body = JSON.parse(response.payload)
        await server.laggingStores.timePassesBetweenRequests()
        const stored = await orsImportsRepository.findById(body.id)

        expect(stored.createdBy).toEqual({
          id: 'test-maintainer-id',
          email: 'maintainer@example.com',
          scope: [
            'admin.read',
            'admin.write',
            'admin.dlq.purge',
            'admin.overseas-site-match-decisions',
            'organisation.search',
            'organisation.read',
            'waste-balance.ledger.read',
            'summary-log.read',
            'market-data.read'
          ]
        })
      })

      it('initiates upload via CDP Uploader', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {
            redirectUrl: 'https://admin.test/overseas-sites/upload'
          }
        })

        const { id } = JSON.parse(response.payload)

        expect(uploadsRepository.orsInitiateCalls).toStrictEqual([
          {
            importId: id,
            redirectUrl: 'https://admin.test/overseas-sites/upload',
            callbackUrl: `${config.get('appBaseUrl')}${signedCallback(`/v1/overseas-sites/imports/${id}/upload-completed`)}`
          }
        ])
      })

      it('resolves the redirectUrl {importId} placeholder before initiating upload', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {
            redirectUrl: '/overseas-sites/imports/{importId}'
          }
        })

        const body = JSON.parse(response.payload)
        const call = uploadsRepository.orsInitiateCalls[0]

        expect(call.redirectUrl).toBe(`/overseas-sites/imports/${body.id}`)
      })

      it('records audit event for import initiation', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {
            redirectUrl: 'https://admin.test/overseas-sites/upload'
          }
        })

        expect(response.statusCode).toBe(StatusCodes.CREATED)

        const body = JSON.parse(response.payload)
        expect(mockCdpAuditing).toHaveBeenCalledWith(
          expect.objectContaining({
            event: {
              category: 'entity',
              subCategory: 'overseas-sites',
              action: 'import-initiated'
            },
            context: { importId: body.id }
          })
        )
      })

      it('generates unique import IDs for each request', async () => {
        const responses = await Promise.all([
          server.inject({
            method: 'POST',
            url: '/v1/overseas-sites/imports',
            ...asServiceMaintainer(),
            payload: { redirectUrl: 'https://admin.test/redirect' }
          }),
          server.inject({
            method: 'POST',
            url: '/v1/overseas-sites/imports',
            ...asServiceMaintainer(),
            payload: { redirectUrl: 'https://admin.test/redirect' }
          })
        ])

        const ids = responses.map((r) => JSON.parse(r.payload).id)
        expect(ids[0]).not.toBe(ids[1])
      })
    })

    describe('authorisation', () => {
      it('returns 401 when not authenticated', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          payload: {
            redirectUrl: 'https://admin.test/redirect'
          }
        })

        expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
      })

      it('returns 403 when authenticated as standard user', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asOperator(),
          payload: {
            redirectUrl: 'https://admin.test/redirect'
          }
        })

        expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      })
    })

    describe('payload validation', () => {
      it('returns 422 when redirectUrl is missing', async () => {
        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {}
        })

        expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      })
    })

    describe('error handling', () => {
      it('re-throws Boom errors from uploads repository', async () => {
        uploadsRepository.initiateOrsImport = vi
          .fn()
          .mockRejectedValue(Boom.badGateway('CDP Uploader is down'))

        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {
            redirectUrl: 'https://admin.test/redirect'
          }
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
      })

      it('returns 500 for unexpected errors', async () => {
        uploadsRepository.initiateOrsImport = vi
          .fn()
          .mockRejectedValue(new Error('Network failure'))

        const response = await server.inject({
          method: 'POST',
          url: '/v1/overseas-sites/imports',
          ...asServiceMaintainer(),
          payload: {
            redirectUrl: 'https://admin.test/redirect'
          }
        })

        expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
      })
    })
  })
})
