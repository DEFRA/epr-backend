import { describe, expect, it } from 'vitest'
import { StatusCodes } from 'http-status-codes'

import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { asServiceMaintainerRead } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOverseasSiteDecision } from '../repository/contract/test-data.js'
import {
  createServerWithDecisions,
  jsonApiBodyOf,
  testOnlyServiceMaintainersReach
} from './route-test-helpers.js'

const request = { method: 'GET', url: '/overseas-site-decisions' }

describe('GET /overseas-site-decisions', () => {
  setupAuthContext()

  testOnlyServiceMaintainersReach(
    async () => (await createServerWithDecisions()).server,
    request,
    StatusCodes.OK
  )

  it('lists every decision as JSON:API resources, by registration number then ORS ID', async () => {
    const { server, repository } = await createServerWithDecisions()
    const later = buildOverseasSiteDecision({
      registrationNumber: toRegistrationNumber('R26EX0000000002PL'),
      orsId: '001',
      counterpart: [],
      reason: 'Not on any application'
    })
    const earlier = buildOverseasSiteDecision({ orsId: '002' })
    await repository.record(later)
    await repository.record(earlier)

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toEqual({
      data: [
        {
          type: 'overseasSiteDecisions',
          id: 'R26EX0000000001PL/002',
          links: { self: '/overseas-site-decisions/R26EX0000000001PL/002' },
          attributes: {
            registrationNumber: 'R26EX0000000001PL',
            orsId: '002',
            site: earlier.site,
            counterpart: earlier.counterpart,
            decidedBy: earlier.decidedBy,
            decidedAt: '2026-12-01T10:00:00.000Z'
          }
        },
        {
          type: 'overseasSiteDecisions',
          id: 'R26EX0000000002PL/001',
          links: { self: '/overseas-site-decisions/R26EX0000000002PL/001' },
          attributes: {
            registrationNumber: 'R26EX0000000002PL',
            orsId: '001',
            site: later.site,
            counterpart: [],
            reason: 'Not on any application',
            decidedBy: later.decidedBy,
            decidedAt: '2026-12-01T10:00:00.000Z'
          }
        }
      ],
      links: { self: '/overseas-site-decisions' }
    })
  })

  it('lists no decisions as an empty collection', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(jsonApiBodyOf(response)).toEqual({
      data: [],
      links: { self: '/overseas-site-decisions' }
    })
  })

  it('says nothing of the cause when the store fails', async () => {
    const { server } = await createServerWithDecisions(() => ({
      record: async () => ({ replaced: false }),
      find: async () => null,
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
})
