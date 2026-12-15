import { describe, expect, it } from 'vitest'
import { StatusCodes } from 'http-status-codes'

import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { asServiceMaintainerRead } from '#test/inject-auth.js'
import { invalidArg } from '#test/type-helpers.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOverseasSiteMatchDecision } from '../repository/contract/test-data.js'
import {
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from '#test/json-api-route-tests.js'
import { createServerWithDecisions } from './route-test-helpers.js'

const request = { method: 'GET', url: '/overseas-site-match-decisions' }

describe('GET /overseas-site-match-decisions', () => {
  setupAuthContext()

  testWhatReachesTheRoute(
    async () => (await createServerWithDecisions()).server,
    request,
    StatusCodes.OK
  )

  it('lists every decision as JSON:API resources, by registration number then ORS ID', async () => {
    const { server, repository } = await createServerWithDecisions()
    const later = buildOverseasSiteMatchDecision({
      registrationNumber: toRegistrationNumber('R26EX0000000002PL'),
      orsId: '001',
      counterpart: [],
      reason: 'Not on any application'
    })
    const earlier = buildOverseasSiteMatchDecision({
      orsId: '002',
      reason: ''
    })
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
          type: 'overseasSiteMatchDecisions',
          id: '500001/R26EX0000000001PL/002',
          links: {
            self: '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/002/match-decision'
          },
          attributes: {
            organisationNumber: '500001',
            registrationNumber: 'R26EX0000000001PL',
            orsId: '002',
            counterpart: earlier.counterpart,
            reason: '',
            decidedBy: earlier.decidedBy,
            decidedAt: '2026-12-01T10:00:00.000Z'
          }
        },
        {
          type: 'overseasSiteMatchDecisions',
          id: '500001/R26EX0000000002PL/001',
          links: {
            self: '/organisations/500001/registrations/R26EX0000000002PL/overseas-sites/001/match-decision'
          },
          attributes: {
            organisationNumber: '500001',
            registrationNumber: 'R26EX0000000002PL',
            orsId: '001',
            counterpart: [],
            reason: 'Not on any application',
            decidedBy: later.decidedBy,
            decidedAt: '2026-12-01T10:00:00.000Z'
          }
        }
      ],
      links: { self: '/overseas-site-match-decisions' }
    })
  })

  it('lists a site that needs investigating with a null counterpart', async () => {
    const { server, repository } = await createServerWithDecisions()
    const reason = 'Two applications name this site differently'
    await repository.create(
      buildOverseasSiteMatchDecision({ counterpart: null, reason })
    )

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response).data).toEqual([
      expect.objectContaining({
        attributes: expect.objectContaining({ counterpart: null, reason })
      })
    ])
  })

  it('lists no decisions as an empty collection', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(jsonApiBodyOf(response)).toEqual({
      data: [],
      links: { self: '/overseas-site-match-decisions' }
    })
  })

  it('says nothing of the cause when the store fails', async () => {
    const { server } = await createServerWithDecisions(() => ({
      create: async () => ({ outcome: 'decision-exists' }),
      change: async () => ({ outcome: 'no-decision' }),
      find: async () => null,
      remove: async () => ({ removed: false }),
      recordApplication: async () => invalidArg(null),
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

  it('refuses to serve a stored decision that is not in the shape the route declares', async () => {
    const { counterpart: _counterpart, ...broken } =
      buildOverseasSiteMatchDecision()
    const { server } = await createServerWithDecisions(() => ({
      create: async () => ({ outcome: 'decision-exists' }),
      change: async () => ({ outcome: 'no-decision' }),
      find: async () => null,
      list: async () => [invalidArg(broken)],
      remove: async () => ({ removed: false }),
      recordApplication: async () => invalidArg(null)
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
