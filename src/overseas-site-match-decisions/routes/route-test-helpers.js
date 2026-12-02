import Joi from 'joi'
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
import { createInMemoryOverseasSiteMatchDecisionsRepository } from '../repository/inmemory.js'
import {
  JSON_API_MEDIA_TYPE,
  jsonApiErrorsSchema
} from '#common/json-api/json-api.js'

/** @import { OverseasSiteMatchDecisionsRepository, OverseasSiteMatchDecisionsRepositoryFactory } from '../repository/port.js' */

/**
 * A test server whose decisions the test can read and write directly.
 *
 * @param {OverseasSiteMatchDecisionsRepositoryFactory} [factory]
 */
export const createServerWithDecisions = async (
  factory = createInMemoryOverseasSiteMatchDecisionsRepository()
) => {
  const server = await createTestServer({
    repositories: { overseasSiteMatchDecisionsRepository: factory }
  })
  /** @type {OverseasSiteMatchDecisionsRepository} */
  const repository = factory(invalidArg(null))
  return { server, repository }
}

/**
 * The response's JSON:API document. An error document must have the declared
 * shape.
 *
 * @param {{ headers: Record<string, unknown>, payload: string }} response
 */
export const jsonApiBodyOf = (response) => {
  expect(response.headers['content-type']).toBe(JSON_API_MEDIA_TYPE)
  const document = JSON.parse(response.payload)
  if ('errors' in document) {
    Joi.assert(document, jsonApiErrorsSchema)
  }
  return document
}

/**
 * Tests that only the two service maintainer tiers reach a route, that no
 * query parameter does, that a client must accept JSON:API, and that each
 * refusal is a JSON:API error document.
 *
 * @param {() => Promise<{ inject: Function }>} serverFor
 * @param {{ method: string, url: string, headers?: Record<string, string>, payload?: object }} request - what `server.inject` takes, without auth
 * @param {number} allowedStatus - what a service maintainer gets
 */
export const testWhatReachesTheRoute = (serverFor, request, allowedStatus) => {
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

  it('refuses a query parameter, which the route does not support', async () => {
    const server = await serverFor()

    const response = await server.inject({
      ...request,
      url: `${request.url}?include=counterpart`,
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '400',
          code: 'unsupported-parameter',
          title: 'The route takes no query parameters',
          source: { parameter: 'include' }
        }
      ]
    })
  })

  it('refuses a client that accepts JSON:API only with a parameter', async () => {
    const server = await serverFor()

    const response = await server.inject({
      ...request,
      headers: {
        ...request.headers,
        accept: 'application/vnd.api+json; charset=utf-8'
      },
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_ACCEPTABLE)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '406', code: 'not-acceptable' })
    ])
  })
}
