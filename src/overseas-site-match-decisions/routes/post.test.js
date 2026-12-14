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
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from '#test/json-api-route-tests.js'
import { createServerWithDecisions } from './route-test-helpers.js'

/** @import { CounterpartCopy } from '../repository/port.js' */

const decisionUrl =
  '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/001/match-decision'

const now = new Date('2026-12-02T10:45:00.000Z')

const { counterpart } = buildOverseasSiteMatchDecision()
const [copy] = /** @type {[CounterpartCopy]} */ (counterpart)

const siteKey = {
  organisationNumber: '500001',
  registrationNumber: 'R26EX0000000001PL',
  orsId: '001'
}

/**
 * @param {object} [attributes]
 * @param {object} [resource] - the resource object's other members
 */
const documentOf = (
  attributes = { ...siteKey, counterpart },
  resource = {}
) => ({
  data: { type: 'overseasSiteMatchDecisions', attributes, ...resource }
})

/** @param {object} payload */
const postRequest = (payload) => ({
  method: 'POST',
  url: '/overseas-site-match-decisions',
  headers: { 'content-type': 'application/vnd.api+json' },
  payload
})

describe('POST /overseas-site-match-decisions', () => {
  setupAuthContext()

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  testWhatReachesTheRoute(
    async () => (await createServerWithDecisions()).server,
    postRequest(documentOf()),
    StatusCodes.CREATED
  )

  it('creates a decision and returns it, with where it lives', async () => {
    const { server, repository } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(
        documentOf({ ...siteKey, counterpart, reason: 'Same name' })
      ),
      ...asServiceMaintainerWrite({
        id: 'person-1',
        email: 'person@example.com',
        name: 'A Person'
      })
    })

    expect(response.statusCode).toBe(StatusCodes.CREATED)
    expect(response.headers.location).toBe(decisionUrl)
    const decidedBy = {
      id: 'person-1',
      email: 'person@example.com',
      name: 'A Person'
    }
    expect(jsonApiBodyOf(response)).toEqual({
      data: {
        type: 'overseasSiteMatchDecisions',
        id: '500001/R26EX0000000001PL/001',
        links: { self: decisionUrl },
        attributes: {
          ...siteKey,
          counterpart,
          reason: 'Same name',
          decidedBy,
          decidedAt: now.toISOString()
        }
      },
      links: { self: decisionUrl }
    })
    expect(
      await repository.find({
        organisationNumber: toOrganisationNumber('500001'),
        registrationNumber: toRegistrationNumber('R26EX0000000001PL'),
        orsId: '001'
      })
    ).toEqual({
      ...siteKey,
      counterpart,
      reason: 'Same name',
      decidedBy,
      decidedAt: now
    })
  })

  it('records an empty reason for a decision that gives none', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerRead()
    })

    expect(jsonApiBodyOf(response).data.attributes.reason).toBe('')
  })

  it('records that a site needs investigating, with a reason that says what', async () => {
    const { server, repository } = await createServerWithDecisions()
    await repository.create(buildOverseasSiteMatchDecision({ orsId: '002' }))
    const reason = 'Two applications name this site differently'

    const response = await server.inject({
      ...postRequest(documentOf({ ...siteKey, counterpart: null, reason })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CREATED)
    expect(jsonApiBodyOf(response).data.attributes).toEqual(
      expect.objectContaining({ counterpart: null, reason })
    )
  })

  it.each([
    ['no reason', {}],
    ['an empty reason', { reason: '' }],
    ['a reason of only whitespace', { reason: ' \t\n ' }]
  ])(
    'refuses a site that needs investigating with %s',
    async (_case, reason) => {
      const { server, repository } = await createServerWithDecisions()

      const response = await server.inject({
        ...postRequest(
          documentOf({ ...siteKey, counterpart: null, ...reason })
        ),
        ...asServiceMaintainerWrite()
      })

      expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      expect(jsonApiBodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'invalid-value',
          source: { pointer: '/data/attributes/reason' }
        })
      ])
      expect(await repository.list()).toEqual([])
    }
  )

  it('refuses a second decision for the site, keeping the first', async () => {
    const { server, repository } = await createServerWithDecisions()
    const first = buildOverseasSiteMatchDecision({ reason: 'Earlier' })
    await repository.create(first)

    const response = await server.inject({
      ...postRequest(documentOf({ ...siteKey, counterpart: [] })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '409',
          code: 'decision-exists',
          title: 'The overseas site already has a decision',
          detail: `Change it with a PATCH to ${decisionUrl}`
        }
      ]
    })
    expect(await repository.find(first)).toEqual(first)
  })

  it("refuses a counterpart holding a copy another site's decision has chosen", async () => {
    const { server, repository } = await createServerWithDecisions()
    await repository.create(
      buildOverseasSiteMatchDecision({ orsId: '002', counterpart })
    )

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '409',
          code: 'counterpart-already-chosen',
          title:
            'Another decision has already chosen a copy in the counterpart',
          source: { pointer: '/data/attributes/counterpart' }
        }
      ]
    })
    expect(await repository.list()).toHaveLength(1)
  })

  it('records a person whose token gives no name by id and email alone', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(documentOf()),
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
      ...postRequest(documentOf()),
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

  it('refuses a type other than overseasSiteMatchDecisions', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(
        documentOf({ ...siteKey, counterpart }, { type: 'overseasSites' })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        status: '409',
        code: 'type-mismatch',
        source: { pointer: '/data/type' }
      })
    ])
  })

  it('refuses an id the client chose', async () => {
    const { server, repository } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(
        documentOf(
          { ...siteKey, counterpart },
          { id: '500001/R26EX0000000001PL/001' }
        )
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '403',
          code: 'client-generated-id',
          title: 'The server gives a decision its id',
          source: { pointer: '/data/id' }
        }
      ]
    })
    expect(await repository.list()).toEqual([])
  })

  it('refuses who decided and when, and what applying did, which the server records', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(
        documentOf({
          ...siteKey,
          counterpart,
          decidedBy: { id: 'someone-else', email: 'else@example.com' },
          decidedAt: '2026-01-01T00:00:00.000Z',
          application: { status: 'applied' }
        })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(jsonApiBodyOf(response).errors).toEqual(
      ['decidedBy', 'decidedAt', 'application'].map((name) => ({
        status: '403',
        code: 'read-only-attribute',
        title: 'A client cannot set this attribute',
        source: { pointer: `/data/attributes/${name}` }
      }))
    )
  })

  it('refuses a document that is not a decision, pointing at each value at fault', async () => {
    const { server, repository } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(
        documentOf({
          ...siteKey,
          orsId: '1',
          counterpart: [{ ...copy, siteId: 'one' }]
        })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(
      jsonApiBodyOf(response).errors.map(
        (/** @type {{ source: object }} */ { source }) => source
      )
    ).toEqual([
      { pointer: '/data/attributes/orsId' },
      { pointer: '/data/attributes/counterpart/0/siteId' }
    ])
    expect(jsonApiBodyOf(response).errors[0]).toEqual({
      status: '400',
      code: 'invalid-value',
      title: 'A value in the document is not valid',
      detail: expect.stringContaining('orsId'),
      source: { pointer: '/data/attributes/orsId' }
    })
    expect(await repository.list()).toEqual([])
  })

  it.each([
    ['organisationNumber'],
    ['registrationNumber'],
    ['orsId'],
    ['counterpart']
  ])('refuses a decision with no %s', async (name) => {
    const { server } = await createServerWithDecisions()
    const attributes = Object.fromEntries(
      Object.entries({ ...siteKey, counterpart }).filter(
        ([attribute]) => attribute !== name
      )
    )

    const response = await server.inject({
      ...postRequest(documentOf(attributes)),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        source: { pointer: `/data/attributes/${name}` }
      })
    ])
  })

  it('refuses a counterpart that lists one copy twice', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(documentOf({ ...siteKey, counterpart: [copy, copy] })),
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
      ...postRequest(documentOf({ ...siteKey, counterpart: [null, null] })),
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
      ...postRequest(documentOf({ ...siteKey, counterpart, 'a/b~c': 'x' })),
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
    const resubmitted = { ...copy, applicationReference: 'APP-EXAMPLE-2' }
    const { applicationReference: _reference, ...unsubmitted } = copy

    const response = await server.inject({
      ...postRequest(
        documentOf({
          ...siteKey,
          counterpart: [copy, resubmitted, unsubmitted]
        })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CREATED)
  })

  it.each([
    ['not sent as JSON:API', 'application/json', 'unsupported-media-type'],
    [
      'sent as JSON:API with a parameter',
      'application/vnd.api+json; charset=utf-8',
      'unsupported-media-type-parameter'
    ]
  ])('returns 415 for a document %s', async (_case, contentType, code) => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(documentOf()),
      headers: { 'content-type': contentType },
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.UNSUPPORTED_MEDIA_TYPE)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '415', code })
    ])
  })

  it('returns 415 for a body sent as JSON:API with a parameter, before reading it', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(documentOf()),
      headers: { 'content-type': 'application/vnd.api+json; charset=utf-8' },
      payload: '{ not JSON',
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.UNSUPPORTED_MEDIA_TYPE)
  })

  it('refuses another type with a 409, even when its attributes are not a decision', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest(
        documentOf({ name: 'An overseas site' }, { type: 'overseasSites' })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ code: 'type-mismatch' })
    ])
  })

  it('takes the meta and jsonapi members JSON:API allows, and ignores them', async () => {
    const { server, repository } = await createServerWithDecisions()
    const document = documentOf(undefined, { meta: { source: 'matching' } })

    const response = await server.inject({
      ...postRequest({
        ...document,
        meta: { client: 'admin' },
        jsonapi: { version: '1.1' }
      }),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CREATED)
    expect(await repository.list()).toEqual([
      expect.not.objectContaining({ meta: expect.anything() })
    ])
  })

  it('refuses a document with no resource', async () => {
    const { server } = await createServerWithDecisions()

    const response = await server.inject({
      ...postRequest({}),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ source: { pointer: '/data' } })
    ])
  })
})
