import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StatusCodes } from 'http-status-codes'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import {
  asServiceMaintainerRead,
  asServiceMaintainerWrite
} from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOverseasSiteMatchDecision } from '../repository/contract/test-data.js'
import {
  createServerWithDecisions,
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from './route-test-helpers.js'

/** @import { CounterpartCopy } from '../repository/port.js' */

const url =
  '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/001/match-decision'

const now = new Date('2026-12-01T16:45:00.000Z')

const { site, counterpart } = buildOverseasSiteMatchDecision()
const [copy] = /** @type {[CounterpartCopy]} */ (counterpart)

/**
 * @param {object} [attributes]
 * @param {object} [resource] - the resource object's other members
 */
const documentOf = (attributes = { site, counterpart }, resource = {}) => ({
  data: {
    type: 'overseasSiteMatchDecisions',
    id: '500001/R26EX0000000001PL/001',
    attributes,
    ...resource
  }
})

/** @param {object} payload */
const putRequest = (payload) => ({
  method: 'PUT',
  url,
  headers: { 'content-type': 'application/vnd.api+json' },
  payload
})

describe('PUT /organisations/{organisationNumber}/registrations/{registrationNumber}/overseas-sites/{orsId}/match-decision', () => {
  setupAuthContext()

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  testWhatReachesTheRoute(
    async () => (await createServerWithDecisions()).server,
    putRequest(documentOf()),
    StatusCodes.CREATED
  )

  it('records a first decision and returns it, with where it lives', async () => {
    const { server, repository } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf({ site, counterpart, reason: 'Same name' })),
      ...asServiceMaintainerWrite({
        id: 'person-1',
        email: 'person@example.com',
        name: 'A Person'
      })
    })

    expect(response.statusCode).toBe(StatusCodes.CREATED)
    expect(response.headers.location).toBe(url)
    const decidedBy = {
      id: 'person-1',
      email: 'person@example.com',
      name: 'A Person'
    }
    expect(jsonApiBodyOf(response)).toEqual({
      data: {
        type: 'overseasSiteMatchDecisions',
        id: '500001/R26EX0000000001PL/001',
        links: { self: url },
        attributes: {
          organisationNumber: '500001',
          registrationNumber: 'R26EX0000000001PL',
          orsId: '001',
          site,
          counterpart,
          reason: 'Same name',
          decidedBy,
          decidedAt: now.toISOString()
        }
      },
      links: { self: url }
    })
    expect(
      await repository.find({
        organisationNumber: toOrganisationNumber('500001'),
        registrationNumber: toRegistrationNumber('R26EX0000000001PL'),
        orsId: '001'
      })
    ).toEqual({
      organisationNumber: '500001',
      registrationNumber: 'R26EX0000000001PL',
      orsId: '001',
      site,
      counterpart,
      reason: 'Same name',
      decidedBy,
      decidedAt: now
    })
  })

  it('replaces an earlier decision for the site', async () => {
    const { server, repository } = await createServerWithDecisions()
    await repository.record(
      buildOverseasSiteMatchDecision({ reason: 'Earlier' })
    )

    const response = await server.inject({
      ...putRequest(documentOf({ site, counterpart: [] })),
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(response.headers.location).toBeUndefined()
    const { attributes } = jsonApiBodyOf(response).data
    expect(attributes.counterpart).toEqual([])
    expect(attributes).not.toHaveProperty('reason')
  })

  it('records a person whose token gives no name by id and email alone', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf()),
      ...asServiceMaintainerWrite({
        id: 'person-2',
        email: 'nameless@example.com'
      })
    })

    expect(jsonApiBodyOf(response).data.attributes.decidedBy).toEqual({
      id: 'person-2',
      email: 'nameless@example.com'
    })
  })

  it('refuses a machine', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf()),
      ...asServiceMaintainerWrite({
        id: 'machine-1',
        name: 'A machine',
        isMachine: true
      })
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '403',
          code: 'not-a-person',
          title: 'Only a person can record a decision'
        }
      ]
    })
  })

  it.each([
    [
      'a type other than overseasSiteMatchDecisions',
      { type: 'overseasSites' },
      'type-mismatch',
      '/data/type'
    ],
    [
      'an id its address does not give',
      { id: '500001/R26EX0000000001PL/002' },
      'id-mismatch',
      '/data/id'
    ]
  ])('refuses a resource with %s', async (_case, resource, code, pointer) => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf({ site, counterpart }, resource)),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '409', code, source: { pointer } })
    ])
  })

  it('refuses a document that is not a decision, pointing at each value at fault', async () => {
    const { server, repository } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(
        documentOf({
          site: { ...site, name: '' },
          counterpart: [{ ...copy, siteId: 'one' }]
        })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      {
        status: '400',
        code: 'invalid-value',
        title: 'A value in the document is not valid',
        detail: expect.any(String),
        source: { pointer: '/data/attributes/site/name' }
      },
      {
        status: '400',
        code: 'invalid-value',
        title: 'A value in the document is not valid',
        detail: expect.any(String),
        source: { pointer: '/data/attributes/counterpart/0/siteId' }
      }
    ])
    expect(await repository.list()).toEqual([])
  })

  it('refuses a counterpart that lists one copy twice', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf({ site, counterpart: [copy, copy] })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        code: 'invalid-value',
        source: { pointer: '/data/attributes/counterpart/1' }
      })
    ])
  })

  it('refuses a counterpart that lists nothing in place of copies', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf({ site, counterpart: [null, null] })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'invalid-value',
          source: { pointer: '/data/attributes/counterpart/0' }
        })
      ])
    )
  })

  it('points at a member whose name holds a slash or a tilde', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf({ site, counterpart, 'a/b~c': 'x' })),
      ...asServiceMaintainerWrite()
    })

    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        source: { pointer: '/data/attributes/a~1b~0c' }
      })
    ])
  })

  it('takes copies of one site on two applications in a year', async () => {
    const { server } = await createServerWithDecisions()
    const resubmitted = {
      ...copy,
      applicationReference: 'APP-EXAMPLE-2'
    }
    const { applicationReference: _reference, ...unsubmitted } = copy

    const response = await server.inject({
      ...putRequest(
        documentOf({
          site,
          counterpart: [copy, resubmitted, unsubmitted]
        })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CREATED)
  })

  it('returns 400 for a path that names no 2026 overseas site', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf()),
      url: '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/01/match-decision',
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '400', code: 'invalid-path' })
    ])
  })

  it('returns 415 for a document that is not sent as JSON:API', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...putRequest(documentOf()),
      headers: { 'content-type': 'application/json' },
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.UNSUPPORTED_MEDIA_TYPE)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        status: '415',
        code: 'unsupported-media-type'
      })
    ])
  })
})
