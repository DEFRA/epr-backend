import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpResponse } from 'msw'
import { StatusCodes } from 'http-status-codes'

import {
  toOrganisationNumber,
  toRegistrationNumber
} from '#domain/organisations/numbers.js'
import { asServiceMaintainerWrite } from '#test/inject-auth.js'
import {
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from '#test/json-api-route-tests.js'
import { invalidArg } from '#test/type-helpers.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  buildOrsIdCorrection,
  buildPendingCorrection,
  storeCorrection
} from '../repository/contract/test-data.js'
import { createInMemoryOrsIdCorrectionsRepository } from '../repository/inmemory.js'
import {
  ORGANISATION_NUMBER,
  REGISTRATION_NUMBER,
  appliedResult,
  changes,
  correctionDocumentOf,
  createServerWithCorrections,
  pairs,
  problemResponse,
  regAccredApi,
  serveOrsIds
} from './route-test-helpers.js'

/** @import { PendingCorrection } from '../repository/port.js' */

const correctionUrl = `/organisations/${ORGANISATION_NUMBER}/registrations/${REGISTRATION_NUMBER}/ors-id-correction`

const key = {
  organisationNumber: toOrganisationNumber(ORGANISATION_NUMBER),
  registrationNumber: toRegistrationNumber(REGISTRATION_NUMBER)
}

const now = new Date('2026-12-10T11:45:00.000Z')

const REASON = 'ORS IDs aligned with the regulator-approved overseas site list'

const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/

const documentOf = (
  /** @type {Parameters<typeof correctionDocumentOf>[1]} */ attributes = undefined,
  /** @type {object} */ resource = {}
) => correctionDocumentOf('orsIdCorrections', attributes, resource)

/** @param {unknown[]} given */
const documentChanging = (given) =>
  documentOf({
    organisationNumber: ORGANISATION_NUMBER,
    registrationNumber: REGISTRATION_NUMBER,
    changes: given
  })

/** @param {object} payload */
const postRequest = (payload) => ({
  method: 'POST',
  url: '/ors-id-corrections',
  headers: { 'content-type': 'application/vnd.api+json' },
  payload
})

const person = {
  id: 'person-1',
  email: 'admin@example.com',
  name: 'An Admin'
}

/**
 * The correction's changes, sent earlier by someone else, with no known
 * outcome.
 *
 * @type {PendingCorrection}
 */
const pendingSentEarlier = {
  status: 'pending',
  ...key,
  changes,
  request: {
    requestId: '0b7a5c1d-2e3f-4a5b-9c6d-7e8f9a0b1c2d',
    pairs,
    reason: REASON
  },
  correctedBy: { id: 'person-0', email: 'earlier@example.com' },
  correctedAt: new Date('2026-12-09T16:00:00.000Z')
}

const refusal = () =>
  problemResponse(409, {
    title: 'The ORS IDs cannot be changed',
    status: 409,
    errors: [
      {
        code: 'ors_id_taken',
        detail: 'A site not in the request holds 004',
        orsIds: ['004']
      },
      { code: 'stale_ors_id' }
    ]
  })

const refusedErrors = [
  {
    status: '422',
    code: 'registration-service-refused',
    title: 'The registration service refused the correction',
    detail: 'ors_id_taken: A site not in the request holds 004 (004)'
  },
  {
    status: '422',
    code: 'registration-service-refused',
    title: 'The registration service refused the correction',
    detail: 'stale_ors_id: The ORS IDs cannot be changed'
  }
]

const unknownOutcome = {
  status: '502',
  code: 'registration-service-failed',
  title: 'The registration service did not answer as it should',
  detail:
    'Whether it corrected the ORS IDs is not known. Send the same changes again to find out.'
}

describe('POST /ors-id-corrections', () => {
  const mswServer = setupAuthContext().getServer()

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('reached by', () => {
    beforeEach(() => {
      serveOrsIds(mswServer)
    })

    testWhatReachesTheRoute(
      async () => (await createServerWithCorrections()).server,
      postRequest(documentOf()),
      StatusCodes.CREATED
    )
  })

  it('sends the registration service a request with a new request ID, the pairs and the reason, for the person applying', async () => {
    const requests = serveOrsIds(mswServer)
    const { server } = await createServerWithCorrections()

    await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(requests).toHaveLength(1)
    expect(new URL(requests[0].url).searchParams.get('dryRun')).toBe('false')
    expect(requests[0].headers.get('x-cdp-user-id')).toBe(person.id)
    expect(requests[0].headers.get('x-cdp-user-name')).toBe(person.name)
    expect(await requests[0].json()).toStrictEqual({
      requestId: expect.stringMatching(UUID),
      pairs,
      reason: REASON
    })
  })

  it('records and returns the correction with what the registration service says it did, with where it lives', async () => {
    const requests = serveOrsIds(mswServer)
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.CREATED)
    expect(response.headers.location).toBe(correctionUrl)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      data: {
        type: 'orsIdCorrections',
        id: `${ORGANISATION_NUMBER}/${REGISTRATION_NUMBER}`,
        links: { self: correctionUrl },
        attributes: {
          organisationNumber: ORGANISATION_NUMBER,
          registrationNumber: REGISTRATION_NUMBER,
          status: 'corrected',
          changes,
          result: appliedResult,
          correctedBy: person,
          correctedAt: now.toISOString()
        }
      },
      links: { self: correctionUrl }
    })
    expect(await repository.find(key)).toStrictEqual({
      status: 'corrected',
      ...key,
      changes,
      request: await requests[0].json(),
      result: appliedResult,
      correctedBy: person,
      correctedAt: now
    })
  })

  it('records a person with no name by their email', async () => {
    serveOrsIds(mswServer)
    const { server, repository } = await createServerWithCorrections()

    await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite({
        id: 'person-2',
        email: 'nameless@example.com',
        name: undefined
      })
    })

    expect((await repository.find(key))?.correctedBy).toStrictEqual({
      id: 'person-2',
      email: 'nameless@example.com'
    })
  })

  it('sends a pair once, however many copies hold it, and leaves out a change to the ORS ID a copy already has', async () => {
    const requests = serveOrsIds(mswServer)
    const { server } = await createServerWithCorrections()

    await server.inject({
      ...postRequest(
        documentChanging([
          changes[0],
          {
            ...changes[0],
            copy: { ...changes[0].copy, applicationReference: 'APP-0002' }
          },
          {
            copy: { year: 2027, siteId: 11 },
            currentOrsId: '005',
            newOrsId: '005'
          }
        ])
      ),
      ...asServiceMaintainerWrite(person)
    })

    expect(await requests[0].json()).toMatchObject({
      pairs: [{ from: '002', to: '004' }]
    })
  })

  it('refuses changes that leave nothing to change, sending and recording nothing', async () => {
    const requests = serveOrsIds(mswServer)
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(
        documentChanging([{ ...changes[0], newOrsId: changes[0].currentOrsId }])
      ),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '422',
        code: 'nothing-to-change',
        title: 'Every copy already has the ORS ID the changes give it'
      }
    ])
    expect(requests).toHaveLength(0)
    expect(await repository.find(key)).toBeNull()
  })

  it('refuses, with an error on each, a change to a copy with no ORS ID, which no pair can name', async () => {
    const requests = serveOrsIds(mswServer)
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(
        documentChanging([changes[0], { ...changes[1], currentOrsId: null }])
      ),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '422',
        code: 'copy-has-no-ors-id',
        title: 'The copy has no ORS ID for the registration service to change',
        source: { pointer: '/data/attributes/changes/1' }
      }
    ])
    expect(requests).toHaveLength(0)
    expect(await repository.find(key)).toBeNull()
  })

  it('refuses a registration already corrected, without asking the registration service again', async () => {
    const requests = serveOrsIds(mswServer)
    const { server, repository } = await createServerWithCorrections()
    const first = buildOrsIdCorrection(key)
    await storeCorrection(repository, first)

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      errors: [
        {
          status: '409',
          code: 'correction-exists',
          title: "The registration's ORS IDs have already been corrected",
          detail: `The correction is at ${correctionUrl}`
        }
      ]
    })
    expect(requests).toHaveLength(0)
    expect(await repository.find(key)).toStrictEqual(first)
  })

  it('refuses a correction recorded while this one was being made, keeping the first', async () => {
    serveOrsIds(mswServer)
    const createRepository = createInMemoryOrsIdCorrectionsRepository()
    const repository = createRepository(invalidArg(null))
    const recordedMeanwhile = buildPendingCorrection(key)
    const { server } = await createServerWithCorrections({
      factory: (logger) => ({
        ...createRepository(logger),
        create: async (correction) => {
          await repository.create(recordedMeanwhile)
          return repository.create(correction)
        }
      })
    })

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors[0].code).toBe('correction-exists')
    expect(await repository.find(key)).toStrictEqual(recordedMeanwhile)
  })

  it('passes on each problem with which the registration service refuses a new request, and removes its record', async () => {
    serveOrsIds(mswServer, refusal)
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response)).toStrictEqual({ errors: refusedErrors })
    expect(await repository.find(key)).toBeNull()
  })

  it.for([
    {
      given: 'fails',
      respond: () => new HttpResponse('Down', { status: 500 })
    },
    {
      given: 'says the registration changed meanwhile',
      respond: () =>
        problemResponse(409, {
          title: 'The registration changed',
          errors: [{ code: 'concurrent_change' }]
        })
    }
  ])(
    'answers 502 and leaves the request pending when the registration service $given, logging why',
    async ({ respond }) => {
      const requests = serveOrsIds(mswServer, respond)
      const { server, repository } = await createServerWithCorrections()

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
      expect(jsonApiBodyOf(response)).toStrictEqual({
        errors: [unknownOutcome]
      })
      expect(await repository.find(key)).toStrictEqual({
        status: 'pending',
        ...key,
        changes,
        request: await requests[0].json(),
        correctedBy: person,
        correctedAt: now
      })
      expect(server.loggerMocks.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `The registration service failed the ORS ID correction of registration ${REGISTRATION_NUMBER}`
        })
      )
    }
  )

  describe('with changes sent earlier and no known outcome', () => {
    it('sends the same request again, for the person who first sent it, and records what became of it', async () => {
      const requests = serveOrsIds(mswServer, () =>
        HttpResponse.json({ changed: false, ...appliedResult })
      )
      const { server, repository } = await createServerWithCorrections()
      await storeCorrection(repository, pendingSentEarlier)

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
      expect(requests).toHaveLength(1)
      expect(await requests[0].json()).toStrictEqual(pendingSentEarlier.request)
      expect(requests[0].headers.get('x-cdp-user-id')).toBe('person-0')
      expect(requests[0].headers.get('x-cdp-user-name')).toBe(
        'earlier@example.com'
      )
      expect(await repository.find(key)).toStrictEqual({
        ...pendingSentEarlier,
        status: 'corrected',
        result: appliedResult
      })
    })

    it('sends it again for the same changes in another order', async () => {
      const requests = serveOrsIds(mswServer)
      const { server, repository } = await createServerWithCorrections()
      await storeCorrection(repository, pendingSentEarlier)

      const response = await server.inject({
        ...postRequest(documentChanging([changes[1], changes[0]])),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.CREATED)
      expect(await requests[0].json()).toStrictEqual(pendingSentEarlier.request)
    })

    it('passes on a refusal of the request sent again, and keeps it pending, in case the first sending was applied', async () => {
      serveOrsIds(mswServer, refusal)
      const { server, repository } = await createServerWithCorrections()
      await storeCorrection(repository, pendingSentEarlier)

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(jsonApiBodyOf(response)).toStrictEqual({ errors: refusedErrors })
      expect(await repository.find(key)).toStrictEqual(pendingSentEarlier)
    })

    it('answers 502 and keeps it pending when the registration service fails again', async () => {
      serveOrsIds(mswServer, () => new HttpResponse('Down', { status: 500 }))
      const { server, repository } = await createServerWithCorrections()
      await storeCorrection(repository, pendingSentEarlier)

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
      expect(jsonApiBodyOf(response)).toStrictEqual({
        errors: [unknownOutcome]
      })
      expect(await repository.find(key)).toStrictEqual(pendingSentEarlier)
    })

    it.for([
      { given: 'a different new ORS ID', change: { newOrsId: '005' } },
      { given: 'a different current ORS ID', change: { currentOrsId: '003' } },
      {
        given: 'a different copy',
        change: { copy: { year: 2027, siteId: 12 } }
      },
      {
        given: 'a different application',
        change: { copy: { ...changes[0].copy, applicationReference: 'APP-9' } }
      },
      {
        given: 'a different year',
        change: { copy: { ...changes[0].copy, year: 2028 } }
      }
    ])('refuses changes with $given, sending nothing', async ({ change }) => {
      const requests = serveOrsIds(mswServer)
      const { server, repository } = await createServerWithCorrections()
      await storeCorrection(repository, pendingSentEarlier)

      const response = await server.inject({
        ...postRequest(
          documentChanging([{ ...changes[0], ...change }, changes[1]])
        ),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(jsonApiBodyOf(response).errors).toStrictEqual([
        {
          status: '409',
          code: 'correction-pending',
          title:
            "Other changes to the registration's ORS IDs have no known outcome",
          detail: 'Send those changes again to find out what became of them.'
        }
      ])
      expect(requests).toHaveLength(0)
      expect(await repository.find(key)).toStrictEqual(pendingSentEarlier)
    })

    it('refuses fewer changes than were sent', async () => {
      const requests = serveOrsIds(mswServer)
      const { server, repository } = await createServerWithCorrections()
      await storeCorrection(repository, pendingSentEarlier)

      const response = await server.inject({
        ...postRequest(documentChanging([changes[0]])),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(requests).toHaveLength(0)
    })
  })

  it('answers 503 when the connection to the registration service is not configured', async () => {
    const { server } = await createServerWithCorrections({
      config: { regAccredApi: { ...regAccredApi, sharedSecret: '' } }
    })

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.SERVICE_UNAVAILABLE)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '503',
        code: 'registration-service-not-configured',
        title: 'The connection to the registration service is not configured'
      }
    ])
  })

  it('refuses a machine, because the registration service records who corrected', async () => {
    const { server } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite({
        id: 'machine-1',
        name: 'A machine',
        isMachine: true
      })
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '403',
        code: 'not-a-person',
        title: 'Only a person can correct ORS IDs'
      }
    ])
  })

  describe('the document', () => {
    it.for([
      { given: 'a valid correction', document: documentOf() },
      { given: 'an invalid one', document: documentChanging([]) }
    ])(
      'refuses $given of a type other than orsIdCorrections',
      async ({ document }) => {
        const { server } = await createServerWithCorrections()

        const response = await server.inject({
          ...postRequest({
            data: { ...document.data, type: 'orsIdCorrectionPreviews' }
          }),
          ...asServiceMaintainerWrite(person)
        })

        expect(response.statusCode).toBe(StatusCodes.CONFLICT)
        expect(jsonApiBodyOf(response).errors).toStrictEqual([
          {
            status: '409',
            code: 'type-mismatch',
            title: "The resource's type must be orsIdCorrections",
            source: { pointer: '/data/type' }
          }
        ])
      }
    )

    it('refuses an id the client chose', async () => {
      const { server } = await createServerWithCorrections()

      const response = await server.inject({
        ...postRequest(documentOf(undefined, { id: 'mine' })),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(jsonApiBodyOf(response).errors[0]).toMatchObject({
        code: 'client-generated-id',
        source: { pointer: '/data/id' }
      })
    })

    it('refuses each attribute that says who corrected and when', async () => {
      const { server } = await createServerWithCorrections()

      const response = await server.inject({
        ...postRequest(
          documentOf({
            organisationNumber: ORGANISATION_NUMBER,
            registrationNumber: REGISTRATION_NUMBER,
            changes,
            correctedBy: person,
            correctedAt: now.toISOString()
          })
        ),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(
        jsonApiBodyOf(response).errors.map(
          (/** @type {{ source: object }} */ { source }) => source
        )
      ).toStrictEqual([
        { pointer: '/data/attributes/correctedBy' },
        { pointer: '/data/attributes/correctedAt' }
      ])
    })

    it.for([
      {
        given: 'no changes',
        changes: [],
        pointer: '/data/attributes/changes'
      },
      {
        given: 'a new ORS ID that is not three digits',
        changes: [{ ...changes[0], newOrsId: '4' }],
        pointer: '/data/attributes/changes/0/newOrsId'
      },
      {
        given: 'a change with no new ORS ID',
        changes: [{ copy: changes[0].copy, currentOrsId: '002' }],
        pointer: '/data/attributes/changes/0/newOrsId'
      },
      {
        given: 'a change with no current ORS ID',
        changes: [{ copy: changes[0].copy, newOrsId: '004' }],
        pointer: '/data/attributes/changes/0/currentOrsId'
      },
      {
        given: 'a copy with no siteId',
        changes: [
          { copy: { year: 2027 }, currentOrsId: '002', newOrsId: '004' }
        ],
        pointer: '/data/attributes/changes/0/copy/siteId'
      },
      {
        given: 'two changes to one copy',
        changes: [changes[0], { ...changes[0], newOrsId: '005' }],
        pointer: '/data/attributes/changes/1'
      },
      {
        given: 'a change that is not an object, after a valid one',
        changes: [changes[0], null],
        pointer: '/data/attributes/changes/1'
      },
      {
        given: 'a change with no copy, after a valid one',
        changes: [changes[0], { currentOrsId: '003', newOrsId: '005' }],
        pointer: '/data/attributes/changes/1/copy'
      }
    ])(
      'refuses $given, pointing at it',
      async ({ changes: given, pointer }) => {
        const { server } = await createServerWithCorrections()

        const response = await server.inject({
          ...postRequest(documentChanging(given)),
          ...asServiceMaintainerWrite(person)
        })

        expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
        expect(jsonApiBodyOf(response).errors).toStrictEqual([
          expect.objectContaining({
            status: '400',
            code: 'invalid-value',
            source: { pointer }
          })
        ])
      }
    )
  })
})
