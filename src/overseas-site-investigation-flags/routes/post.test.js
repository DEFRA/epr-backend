import { StatusCodes } from 'http-status-codes'

import {
  asServiceMaintainerRead,
  asServiceMaintainerWrite
} from '#test/inject-auth.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOverseasSiteInvestigationFlag } from '../repository/contract/test-data.js'
import {
  createServerWithFlags,
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from './route-test-helpers.js'

const flagUrl =
  '/organisations/500001/registrations/R26EX0000000001PL/overseas-sites/001/investigation-flag'

const now = new Date('2026-12-02T10:45:00.000Z')

const siteKey = {
  organisationNumber: '500001',
  registrationNumber: 'R26EX0000000001PL',
  orsId: '001'
}

const note = 'Two applications name this site differently'

/**
 * @param {object} [attributes]
 * @param {object} [resource] - the resource object's other members
 */
const documentOf = (attributes = { ...siteKey, note }, resource = {}) => ({
  data: { type: 'overseasSiteInvestigationFlags', attributes, ...resource }
})

/** @param {object} payload */
const postRequest = (payload) => ({
  method: 'POST',
  url: '/overseas-site-investigation-flags',
  headers: { 'content-type': 'application/vnd.api+json' },
  payload
})

describe('POST /overseas-site-investigation-flags', () => {
  setupAuthContext()

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  testWhatReachesTheRoute(
    async () => (await createServerWithFlags()).server,
    postRequest(documentOf()),
    StatusCodes.CREATED
  )

  it('flags the site and returns the flag, with where it lives', async () => {
    const { server, repository } = await createServerWithFlags()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite({
        id: 'person-1',
        email: 'person@example.com',
        name: 'A Person'
      })
    })

    expect(response.statusCode).toBe(StatusCodes.CREATED)
    expect(response.headers.location).toBe(flagUrl)
    const flaggedBy = {
      id: 'person-1',
      email: 'person@example.com',
      name: 'A Person'
    }
    expect(jsonApiBodyOf(response)).toEqual({
      data: {
        type: 'overseasSiteInvestigationFlags',
        id: '500001/R26EX0000000001PL/001',
        links: { self: flagUrl },
        attributes: {
          ...siteKey,
          note,
          flaggedBy,
          flaggedAt: now.toISOString()
        }
      },
      links: { self: flagUrl }
    })
    expect(await repository.list()).toEqual([
      { ...siteKey, note, flaggedBy, flaggedAt: now }
    ])
  })

  it('refuses a second flag for the site, keeping the first', async () => {
    const { server, repository } = await createServerWithFlags()
    const first = buildOverseasSiteInvestigationFlag({ note: 'Earlier' })
    await repository.create(first)

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '409',
          code: 'flag-exists',
          title: 'The overseas site already has an investigation flag'
        }
      ]
    })
    expect(await repository.list()).toEqual([first])
  })

  it('records a person whose token gives no name by id and email alone', async () => {
    const { server } = await createServerWithFlags()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerRead({
        id: 'person-2',
        email: 'nameless@example.com'
      })
    })

    expect(jsonApiBodyOf(response).data.attributes.flaggedBy).toEqual({
      id: 'person-2',
      email: 'nameless@example.com'
    })
  })

  it('refuses a machine', async () => {
    const { server } = await createServerWithFlags()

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
          title: 'Only a person can flag a site'
        }
      ]
    })
  })

  it('refuses a type other than overseasSiteInvestigationFlags', async () => {
    const { server } = await createServerWithFlags()

    const response = await server.inject({
      ...postRequest(
        documentOf(undefined, { type: 'overseasSiteMatchDecisions' })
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

  it('refuses another type with a 409, even when its attributes are not a flag', async () => {
    const { server } = await createServerWithFlags()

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

  it('refuses an id the client chose', async () => {
    const { server, repository } = await createServerWithFlags()

    const response = await server.inject({
      ...postRequest(
        documentOf(undefined, { id: '500001/R26EX0000000001PL/001' })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(jsonApiBodyOf(response)).toEqual({
      errors: [
        {
          status: '403',
          code: 'client-generated-id',
          title: 'The server gives a flag its id',
          source: { pointer: '/data/id' }
        }
      ]
    })
    expect(await repository.list()).toEqual([])
  })

  it('refuses who flagged and when, which the server records', async () => {
    const { server, repository } = await createServerWithFlags()

    const response = await server.inject({
      ...postRequest(
        documentOf({
          ...siteKey,
          note,
          flaggedBy: { id: 'someone-else', email: 'else@example.com' },
          flaggedAt: '2026-01-01T00:00:00.000Z'
        })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(jsonApiBodyOf(response).errors).toEqual(
      ['flaggedBy', 'flaggedAt'].map((name) => ({
        status: '403',
        code: 'read-only-attribute',
        title: 'A client cannot set this attribute',
        source: { pointer: `/data/attributes/${name}` }
      }))
    )
    expect(await repository.list()).toEqual([])
  })

  it('refuses a document that is not a flag, pointing at each value at fault', async () => {
    const { server, repository } = await createServerWithFlags()

    const response = await server.inject({
      ...postRequest(documentOf({ ...siteKey, orsId: '1', note: 42 })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    const { errors } = jsonApiBodyOf(response)
    expect(
      errors.map((/** @type {{ source: object }} */ { source }) => source)
    ).toEqual([
      { pointer: '/data/attributes/orsId' },
      { pointer: '/data/attributes/note' }
    ])
    expect(errors[0]).toEqual({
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
    ['note']
  ])('refuses a flag with no %s', async (name) => {
    const { server } = await createServerWithFlags()
    const attributes = Object.fromEntries(
      Object.entries({ ...siteKey, note }).filter(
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

  it.each([
    ['an empty note', ''],
    ['a note of only whitespace', ' \t\n ']
  ])('refuses %s', async (_case, blank) => {
    const { server, repository } = await createServerWithFlags()

    const response = await server.inject({
      ...postRequest(documentOf({ ...siteKey, note: blank })),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(await repository.list()).toEqual([])
    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        code: 'invalid-value',
        source: { pointer: '/data/attributes/note' }
      })
    ])
  })

  it('records the note without its surrounding whitespace', async () => {
    const { server, repository } = await createServerWithFlags()

    await server.inject({
      ...postRequest(documentOf({ ...siteKey, note: `  ${note}\n` })),
      ...asServiceMaintainerWrite()
    })

    expect(await repository.list()).toEqual([expect.objectContaining({ note })])
  })

  it('points at a member whose name holds a slash or a tilde', async () => {
    const { server } = await createServerWithFlags()

    const response = await server.inject({
      ...postRequest(documentOf({ ...siteKey, note, 'a/b~c': 'x' })),
      ...asServiceMaintainerWrite()
    })

    expect(jsonApiBodyOf(response).errors).toEqual([
      expect.objectContaining({
        source: { pointer: '/data/attributes/a~1b~0c' }
      })
    ])
  })

  it.each([
    ['not sent as JSON:API', 'application/json', 'unsupported-media-type'],
    [
      'sent as JSON:API with a parameter',
      'application/vnd.api+json; charset=utf-8',
      'unsupported-media-type-parameter'
    ]
  ])('returns 415 for a document %s', async (_case, contentType, code) => {
    const { server } = await createServerWithFlags()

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

  it('takes the meta and jsonapi members JSON:API allows, and ignores them', async () => {
    const { server, repository } = await createServerWithFlags()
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
    const { server } = await createServerWithFlags()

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
