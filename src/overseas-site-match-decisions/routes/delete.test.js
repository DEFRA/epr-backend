import { describe, expect, it } from 'vitest'
import { StatusCodes } from 'http-status-codes'

import { asServiceMaintainerRead } from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOverseasSiteMatchDecision } from '../repository/contract/test-data.js'
import {
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from '#test/json-api-route-tests.js'
import { createServerWithDecisions } from './route-test-helpers.js'

const url =
  '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/001/match-decision'

describe('DELETE /organisations/{organisationNumber}/registrations/{registrationNumber}/overseas-sites/{orsId}/match-decision', () => {
  setupAuthContext()

  testWhatReachesTheRoute(
    async () => {
      const { server, repository } = await createServerWithDecisions()
      await repository.create(buildOverseasSiteMatchDecision())
      return server
    },
    { method: 'DELETE', url },
    StatusCodes.NO_CONTENT
  )

  it("removes the site's decision", async () => {
    const { server, repository } = await createServerWithDecisions()
    const decision = buildOverseasSiteMatchDecision()
    await repository.create(decision)

    const response = await server.inject({
      method: 'DELETE',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.NO_CONTENT)
    expect(response.payload).toBe('')
    expect(await repository.find(decision)).toBeNull()
  })

  it('returns 404 for a site with no decision', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      method: 'DELETE',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '404', code: 'no-decision' })
    ])
  })

  it('returns 400 for a path that names no 2026 overseas site', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      method: 'DELETE',
      url: '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/ABC/match-decision',
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '400', code: 'invalid-path' })
    ])
  })
})
