import { describe, expect, it } from 'vitest'
import { StatusCodes } from 'http-status-codes'

import { asServiceMaintainerRead } from '#test/inject-auth.js'
import { invalidArg } from '#test/type-helpers.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  buildOverseasSiteMatchDecision,
  buildPendingApplication
} from '../repository/contract/test-data.js'
import {
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from '#test/json-api-route-tests.js'
import { createServerWithDecisions } from './route-test-helpers.js'

const url =
  '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/001/match-decision'

describe('GET /organisations/{organisationNumber}/registrations/{registrationNumber}/overseas-sites/{orsId}/match-decision', () => {
  setupAuthContext()

  testWhatReachesTheRoute(
    async () => {
      const { server, repository } = await createServerWithDecisions()
      await repository.create(buildOverseasSiteMatchDecision())
      return server
    },
    { method: 'GET', url },
    StatusCodes.OK
  )

  it("returns the site's decision as a JSON:API document", async () => {
    const { server, repository } = await createServerWithDecisions()
    const decision = buildOverseasSiteMatchDecision({ reason: 'Same name' })
    await repository.create(decision)

    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toEqual({
      data: {
        type: 'overseasSiteMatchDecisions',
        id: '500001/R26EX0000000001PL/001',
        links: { self: url },
        attributes: {
          organisationNumber: '500001',
          registrationNumber: 'R26EX0000000001PL',
          orsId: '001',
          counterpart: decision.counterpart,
          reason: 'Same name',
          decidedBy: decision.decidedBy,
          decidedAt: '2026-12-01T10:00:00.000Z'
        }
      },
      links: { self: url }
    })
  })

  it('returns what applying did to a site, with no decision where no person decided it', async () => {
    const { server, repository } = await createServerWithDecisions()
    const application = buildPendingApplication()
    await repository.recordApplication(
      {
        organisationNumber: toOrganisationNumber('500001'),
        registrationNumber: toRegistrationNumber('R26EX0000000001PL'),
        orsId: '001'
      },
      application
    )

    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response).data.attributes).toEqual({
      organisationNumber: '500001',
      registrationNumber: 'R26EX0000000001PL',
      orsId: '001',
      application: {
        ...application,
        appliedAt: '2026-12-14T10:00:00.000Z'
      }
    })
  })

  it("returns a person's decision with what applying did to the site", async () => {
    const { server, repository } = await createServerWithDecisions()
    const decision = buildOverseasSiteMatchDecision()
    await repository.create(decision)
    await repository.recordApplication(decision, {
      ...buildPendingApplication(),
      status: 'applied',
      pairs: [{ from: '101', to: '001', outcome: 'corrected', years: [2027] }]
    })

    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response).data.attributes).toMatchObject({
      decidedBy: decision.decidedBy,
      application: { status: 'applied' }
    })
  })

  it("refuses to serve a refused application with no problems, which isn't the shape the route declares", async () => {
    const { server, repository } = await createServerWithDecisions()
    const decision = buildOverseasSiteMatchDecision()
    await repository.recordApplication(
      decision,
      invalidArg({ ...buildPendingApplication(), status: 'refused' })
    )

    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
  })

  it('returns 404 for a site with no decision', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '404',
          code: 'no-decision',
          title: 'No decision has been recorded for this overseas site'
        }
      ]
    })
  })

  it.each([
    [
      'an organisation number that starts with 0',
      '0500001',
      'R26EX0000000001PL',
      '001'
    ],
    [
      'a registration number in lower case',
      '500001',
      'r26ex0000000001pl',
      '001'
    ],
    ['an ORS ID that is not three digits', '500001', 'R26EX0000000001PL', '1']
  ])('returns 400 for %s', async (_case, organisation, registration, ors) => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      method: 'GET',
      url: `/organisations/${organisation}/registrations/${registration}/overseas-sites/${ors}/match-decision`,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        status: '400',
        code: 'invalid-path',
        title: 'The path does not name a 2026 overseas site'
      })
    ])
  })

  it('refuses to serve a stored decision that is not in the shape the route declares', async () => {
    const { counterpart: _counterpart, ...broken } =
      buildOverseasSiteMatchDecision()
    const { server } = await createServerWithDecisions(() => ({
      create: async () => ({ outcome: 'decision-exists' }),
      change: async () => ({ outcome: 'no-decision' }),
      find: async () => invalidArg(broken),
      list: async () => [],
      remove: async () => ({ removed: false }),
      recordApplication: async () => invalidArg(null)
    }))

    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.INTERNAL_SERVER_ERROR)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '500', code: 'internal-server-error' })
    ])
  })

  it("ignores a content type that is not JSON:API's", async () => {
    const { server, repository } = await createServerWithDecisions()
    await repository.create(buildOverseasSiteMatchDecision())

    const response = await server.inject({
      method: 'GET',
      url,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
  })

  it("returns 415 for JSON:API's content type with a parameter, even with no body", async () => {
    const { server, repository } = await createServerWithDecisions()
    await repository.create(buildOverseasSiteMatchDecision())

    const response = await server.inject({
      method: 'GET',
      url,
      headers: { 'content-type': 'application/vnd.api+json; charset=utf-8' },
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.UNSUPPORTED_MEDIA_TYPE)
  })
})
