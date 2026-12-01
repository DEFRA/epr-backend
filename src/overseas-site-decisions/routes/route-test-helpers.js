import { describe, expect, it } from 'vitest'
import { StatusCodes } from 'http-status-codes'

import {
  asRegulator,
  asServiceMaintainerRead,
  asServiceMaintainerWrite,
  asSupport,
  asUnscopedAdminUser
} from '#test/inject-auth.js'
import { createTestServer } from '#test/create-test-server.js'
import { invalidArg } from '#test/type-helpers.js'
import { createInMemoryOverseasSiteDecisionsRepository } from '../repository/inmemory.js'
import { JSON_API_MEDIA_TYPE } from './json-api.js'

/** @import { OverseasSiteDecisionsRepository, OverseasSiteDecisionsRepositoryFactory } from '../repository/port.js' */

/**
 * A test server whose decisions the test can read and write directly.
 *
 * @param {OverseasSiteDecisionsRepositoryFactory} [factory]
 */
export const createServerWithDecisions = async (
  factory = createInMemoryOverseasSiteDecisionsRepository()
) => {
  const server = await createTestServer({
    repositories: { overseasSiteDecisionsRepository: factory }
  })
  /** @type {OverseasSiteDecisionsRepository} */
  const repository = factory(invalidArg(null))
  return { server, repository }
}

/** @param {{ headers: Record<string, unknown>, payload: string }} response */
export const jsonApiBodyOf = (response) => {
  expect(response.headers['content-type']).toBe(JSON_API_MEDIA_TYPE)
  return JSON.parse(response.payload)
}

/**
 * Tests that only the two service maintainer tiers reach a route, and that a
 * refusal is a JSON:API error document.
 *
 * @param {() => Promise<{ inject: Function }>} serverFor
 * @param {object} request - what `server.inject` takes, without auth
 * @param {number} allowedStatus - what a service maintainer gets
 */
export const testOnlyServiceMaintainersReach = (
  serverFor,
  request,
  allowedStatus
) => {
  describe('who can call it', () => {
    it.each([
      ['the write tier', asServiceMaintainerWrite],
      ['the maintainer tier', asServiceMaintainerRead]
    ])('lets %s through', async (_tier, as) => {
      const server = await serverFor()

      const response = await server.inject({ ...request, ...as() })

      expect(response.statusCode).toBe(allowedStatus)
    })

    it.each([
      ['the support tier', asSupport],
      ['a regulator', asRegulator],
      ['a user with no admin tier', asUnscopedAdminUser]
    ])('refuses %s with a JSON:API error', async (_tier, as) => {
      const server = await serverFor()

      const response = await server.inject({ ...request, ...as() })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(jsonApiBodyOf(response)).toEqual({
        errors: [
          { status: '403', code: 'forbidden', title: 'Insufficient scope' }
        ]
      })
    })

    it('refuses an unauthenticated request with a JSON:API error and a challenge', async () => {
      const server = await serverFor()

      const response = await server.inject(request)

      expect(response.statusCode).toBe(StatusCodes.UNAUTHORIZED)
      expect(response.headers['www-authenticate']).toBeDefined()
      expect(jsonApiBodyOf(response).errors).toEqual([
        expect.objectContaining({ status: '401', code: 'unauthorized' })
      ])
    })
  })
}
