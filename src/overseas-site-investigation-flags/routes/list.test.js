import { StatusCodes } from 'http-status-codes'

import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { asServiceMaintainerRead } from '#test/inject-auth.js'
import { invalidArg } from '#test/type-helpers.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOverseasSiteInvestigationFlag } from '../repository/contract/test-data.js'
import {
  createServerWithFlags,
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from './route-test-helpers.js'

const request = { method: 'GET', url: '/overseas-site-investigation-flags' }

describe('GET /overseas-site-investigation-flags', () => {
  setupAuthContext()

  testWhatReachesTheRoute(
    async () => (await createServerWithFlags()).server,
    request,
    StatusCodes.OK
  )

  it('lists every flag as JSON:API resources, by registration number then ORS ID', async () => {
    const { server, repository } = await createServerWithFlags()
    const later = buildOverseasSiteInvestigationFlag({
      registrationNumber: toRegistrationNumber('R26EX0000000002PL'),
      orsId: '001',
      note: 'Address does not match'
    })
    const earlier = buildOverseasSiteInvestigationFlag({ orsId: '002' })
    await repository.create(later)
    await repository.create(earlier)

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toEqual({
      data: [
        {
          type: 'overseasSiteInvestigationFlags',
          id: '500001/R26EX0000000001PL/002',
          links: {
            self: '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/002/investigation-flag'
          },
          attributes: {
            organisationNumber: '500001',
            registrationNumber: 'R26EX0000000001PL',
            orsId: '002',
            note: earlier.note,
            flaggedBy: earlier.flaggedBy,
            flaggedAt: '2026-12-01T10:00:00.000Z'
          }
        },
        {
          type: 'overseasSiteInvestigationFlags',
          id: '500001/R26EX0000000002PL/001',
          links: {
            self: '/organisations/500001/registrations/R26EX0000000002PL/overseas-sites/001/investigation-flag'
          },
          attributes: {
            organisationNumber: '500001',
            registrationNumber: 'R26EX0000000002PL',
            orsId: '001',
            note: 'Address does not match',
            flaggedBy: later.flaggedBy,
            flaggedAt: '2026-12-01T10:00:00.000Z'
          }
        }
      ],
      links: { self: '/overseas-site-investigation-flags' }
    })
  })

  it('lists no flags as an empty collection', async () => {
    const { server } = await createServerWithFlags()

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(jsonApiBodyOf(response)).toEqual({
      data: [],
      links: { self: '/overseas-site-investigation-flags' }
    })
  })

  it('says nothing of the cause when the store fails', async () => {
    const { server } = await createServerWithFlags(() => ({
      create: async () => ({ outcome: 'flag-exists' }),
      remove: async () => ({ removed: false }),
      list: async () => {
        throw new Error('connection to mongodb://secret-host refused')
      }
    }))

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '500',
          code: 'internal-server-error',
          title: 'An internal server error occurred'
        }
      ]
    })
  })

  it('refuses to serve a stored flag that is not in the shape the route declares', async () => {
    const { note: _note, ...broken } = buildOverseasSiteInvestigationFlag()
    const { server } = await createServerWithFlags(() => ({
      create: async () => ({ outcome: 'flag-exists' }),
      remove: async () => ({ removed: false }),
      list: async () => [invalidArg(broken)]
    }))

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '500', code: 'internal-server-error' })
    ])
  })
})
