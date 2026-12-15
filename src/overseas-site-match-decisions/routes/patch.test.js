import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StatusCodes } from 'http-status-codes'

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

const url =
  '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/001/match-decision'

const now = new Date('2026-12-02T11:30:00.000Z')

const earlier = buildOverseasSiteMatchDecision({ reason: 'Same name' })
const [copy] = /** @type {[CounterpartCopy]} */ (earlier.counterpart)

/**
 * @param {object} attributes
 * @param {object} [resource] - the resource object's other members
 */
const documentOf = (attributes, resource = {}) => ({
  data: {
    type: 'overseasSiteMatchDecisions',
    id: '500001/R26EX0000000001PL/001',
    attributes,
    ...resource
  }
})

/** @param {object} payload */
const patchRequest = (payload) => ({
  method: 'PATCH',
  url,
  headers: { 'content-type': 'application/vnd.api+json' },
  payload
})

const createServerWithEarlierDecision = async () => {
  const { server, repository } = await createServerWithDecisions()
  await repository.create(earlier)
  return { server, repository }
}

describe('PATCH /organisations/{organisationNumber}/registrations/{registrationNumber}/overseas-sites/{orsId}/match-decision', () => {
  setupAuthContext()

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  testWhatReachesTheRoute(
    async () => (await createServerWithEarlierDecision()).server,
    patchRequest(documentOf({ reason: 'Checked' })),
    StatusCodes.OK
  )

  it('changes only what the document names, and records who changed it and when', async () => {
    const { server, repository } = await createServerWithEarlierDecision()
    const decidedBy = {
      id: 'person-2',
      email: 'second@example.com',
      name: 'A Second Person'
    }

    const response = await server.inject({
      ...patchRequest(documentOf({ reason: 'Same name and address' })),
      ...asServiceMaintainerRead(decidedBy)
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
          counterpart: earlier.counterpart,
          reason: 'Same name and address',
          decidedBy,
          decidedAt: now.toISOString()
        }
      },
      links: { self: url }
    })
    expect(await repository.find(earlier)).toEqual({
      ...earlier,
      reason: 'Same name and address',
      decidedBy,
      decidedAt: now
    })
  })

  it('re-decides the counterpart with the reason its decider gave', async () => {
    const { server } = await createServerWithEarlierDecision()
    const counterpart = [{ ...copy, siteId: 2 }]

    const response = await server.inject({
      ...patchRequest(documentOf({ counterpart, reason: '' })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response).data.attributes).toEqual(
      expect.objectContaining({ counterpart, reason: '' })
    )
  })

  it("refuses a counterpart holding a copy another site's decision has chosen", async () => {
    const { server, repository } = await createServerWithEarlierDecision()
    const other = buildOverseasSiteMatchDecision({
      orsId: '002',
      counterpart: [{ ...copy, siteId: 2 }]
    })
    await repository.create(other)

    const response = await server.inject({
      ...patchRequest(
        documentOf({ counterpart: other.counterpart, reason: '' })
      ),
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
    expect(await repository.find(earlier)).toEqual(earlier)
  })

  it('refuses a new counterpart without the reason its decider gave', async () => {
    const { server, repository } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(documentOf({ counterpart: [] })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        code: 'invalid-value',
        source: { pointer: '/data/attributes' }
      })
    ])
    expect(await repository.find(earlier)).toEqual(earlier)
  })

  it('flags a decided site as needing investigation', async () => {
    const { server, repository } = await createServerWithEarlierDecision()
    const reason = 'The address on the application has changed'

    const response = await server.inject({
      ...patchRequest(documentOf({ counterpart: null, reason })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response).data.attributes).toEqual(
      expect.objectContaining({ counterpart: null, reason })
    )
    expect(await repository.find(earlier)).toEqual(
      expect.objectContaining({ counterpart: null, reason })
    )
  })

  it('decides later the counterpart of a site that needed investigating', async () => {
    const { server, repository } = await createServerWithDecisions()
    await repository.create({
      ...earlier,
      counterpart: null,
      reason: 'Needs a call to the operator'
    })

    const response = await server.inject({
      ...patchRequest(
        documentOf({ counterpart: earlier.counterpart, reason: 'Called' })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response).data.attributes).toEqual(
      expect.objectContaining({
        counterpart: earlier.counterpart,
        reason: 'Called'
      })
    )
  })

  it.each([
    ['an empty reason', ''],
    ['a reason of only whitespace', ' \t\n ']
  ])(
    'refuses flagging a site as needing investigation with %s',
    async (_case, reason) => {
      const { server, repository } = await createServerWithEarlierDecision()

      const response = await server.inject({
        ...patchRequest(documentOf({ counterpart: null, reason })),
        ...asServiceMaintainerWrite()
      })

      expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
      expect(jsonApiBodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'invalid-value',
          source: { pointer: '/data/attributes/reason' }
        })
      ])
      expect(await repository.find(earlier)).toEqual(earlier)
    }
  )

  it('clears the reason with an empty one', async () => {
    const { server } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(documentOf({ reason: '' })),
      ...asServiceMaintainerWrite()
    })

    expect(jsonApiBodyOf(response).data.attributes.reason).toBe('')
  })

  it('returns 404 for a site with no decision', async () => {
    const { server, repository } = await createServerWithDecisions()

    const response = await server.inject({
      ...patchRequest(documentOf({ reason: 'Checked' })),
      ...asServiceMaintainerWrite()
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
    expect(await repository.list()).toEqual([])
  })

  it('refuses a machine', async () => {
    const { server, repository } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(documentOf({ reason: 'Checked' })),
      ...asServiceMaintainerWrite({
        id: 'machine-1',
        name: 'A machine',
        isMachine: true
      })
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '403', code: 'not-a-person' })
    ])
    expect(await repository.find(earlier)).toEqual(earlier)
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
    const { server } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(documentOf({ reason: 'Checked' }, resource)),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '409', code, source: { pointer } })
    ])
  })

  it('refuses a change to what names the site, to who decided and when, or to what applying did', async () => {
    const { server, repository } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(
        documentOf({
          organisationNumber: '500002',
          registrationNumber: 'R26EX0000000002PL',
          orsId: '002',
          decidedBy: { id: 'someone-else', email: 'else@example.com' },
          decidedAt: '2026-01-01T00:00:00.000Z',
          application: { status: 'applied' }
        })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(
      jsonApiBodyOf(response).errors.map(
        (/** @type {{ source: object }} */ { source }) => source
      )
    ).toEqual(
      [
        'organisationNumber',
        'registrationNumber',
        'orsId',
        'decidedBy',
        'decidedAt',
        'application'
      ].map((name) => ({ pointer: `/data/attributes/${name}` }))
    )
    expect(await repository.find(earlier)).toEqual(earlier)
  })

  it('refuses a document that changes nothing', async () => {
    const { server } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(documentOf({})),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        code: 'invalid-value',
        source: { pointer: '/data/attributes' }
      })
    ])
  })

  it('refuses a value that is not valid, pointing at it', async () => {
    const { server } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(
        documentOf({
          counterpart: [copy, copy],
          reason: ''
        })
      ),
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

  it('returns 400 for a path that names no 2026 overseas site', async () => {
    const { server } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(documentOf({ reason: 'Checked' })),
      url: '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/01/match-decision',
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({ status: '400', code: 'invalid-path' })
    ])
  })

  it('returns 415 for a document sent as JSON:API with a parameter', async () => {
    const { server } = await createServerWithEarlierDecision()

    const response = await server.inject({
      ...patchRequest(documentOf({ reason: 'Checked' })),
      headers: { 'content-type': 'application/vnd.api+json; charset=utf-8' },
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.UNSUPPORTED_MEDIA_TYPE)
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        status: '415',
        code: 'unsupported-media-type-parameter'
      })
    ])
  })
})
