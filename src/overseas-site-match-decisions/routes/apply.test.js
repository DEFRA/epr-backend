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
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOverseasSiteMatchDecision } from '../repository/contract/test-data.js'
import {
  ORGANISATION_NUMBER,
  REGISTRATION_NUMBER,
  changes,
  correctionDocumentOf,
  createServerWithRecords,
  pairs,
  problemResponse,
  regAccredApi,
  registrationServiceResult,
  serveApplies,
  bodyOf
} from './ors-id-changes-test-helpers.js'

/** @import { Application, OverseasSiteMatchDecisionsRepository } from '../repository/port.js' */

const registration = {
  organisationNumber: toOrganisationNumber(ORGANISATION_NUMBER),
  registrationNumber: toRegistrationNumber(REGISTRATION_NUMBER)
}

/** @param {string} orsId */
const siteKey = (orsId) => ({ ...registration, orsId })

/** @param {string} orsId */
const siteAddress = (orsId) =>
  `/organisations/${ORGANISATION_NUMBER}/registrations/${REGISTRATION_NUMBER}/overseas-sites/${orsId}/match-decision`

const now = new Date('2026-12-14T11:45:00.000Z')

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
 * The moves the helper's changes make. The first copy takes 004, and the
 * second gives it up, so the site 004 records both.
 */
const moves = [
  { copy: changes[0].copy, from: '002', to: '004' },
  { copy: changes[1].copy, from: '004', to: null, picked: '011' }
]

/** A change that moves a third copy onto another 2026 site's ORS ID. */
const changeTo006 = {
  copy: { year: 2027, applicationReference: 'APP-0001', siteId: 12 },
  currentOrsId: '003',
  newOrsId: '006'
}

/** The registration's changes, sent earlier by someone else, with no known outcome. */
const pendingSentEarlier = {
  status: /** @type {const} */ ('pending'),
  requestId: '0b7a5c1d-2e3f-4a5b-9c6d-7e8f9a0b1c2d',
  moves,
  appliedBy: { id: 'person-0', email: 'earlier@example.com' },
  appliedAt: new Date('2026-12-09T16:00:00.000Z')
}

/** @param {OverseasSiteMatchDecisionsRepository} repository */
const storePendingSentEarlier = (repository) =>
  repository.recordApplication(siteKey('004'), pendingSentEarlier)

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

const refusedProblems = [
  {
    code: 'ors_id_taken',
    detail: 'A site not in the request holds 004',
    orsIds: ['004']
  },
  { code: 'stale_ors_id' }
]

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

/** Refusals the registration service gives only when asked to apply. */
const refusalsOfARealRun = [
  {
    given: "that breaks a rule of the registration service's domain model",
    respond: () =>
      problemResponse(409, {
        title: 'The change breaks a rule of the domain model.',
        status: 409,
        rule: 'YearAlreadyAccredited'
      }),
    problem: {
      code: 'YearAlreadyAccredited',
      detail: 'The change breaks a rule of the domain model.'
    }
  },
  {
    given: 'while the registration service cannot correct ORS IDs',
    respond: () =>
      problemResponse(503, {
        title: 'The ORS IDs could not be corrected',
        status: 503,
        errors: [
          {
            code: 'alignment_unavailable',
            detail: 'ORS IDs cannot be corrected now.'
          }
        ]
      }),
    problem: {
      code: 'alignment_unavailable',
      detail: 'ORS IDs cannot be corrected now.'
    }
  }
]

/** @param {{ code: string, detail: string }} problem */
const refusedErrorOf = ({ code, detail }) => ({
  status: '422',
  code: 'registration-service-refused',
  title: 'The registration service refused the correction',
  detail: `${code}: ${detail}`
})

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
      serveApplies(mswServer)
    })

    testWhatReachesTheRoute(
      async () => (await createServerWithRecords()).server,
      postRequest(documentOf()),
      StatusCodes.OK
    )
  })

  it('sends the registration service a request with a new request ID, the pairs and the reason, for the person applying', async () => {
    const requests = serveApplies(mswServer)
    const { server } = await createServerWithRecords()

    await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(requests).toHaveLength(1)
    expect(new URL(requests[0].url).searchParams.get('dryRun')).toBe('false')
    expect(requests[0].headers.get('x-cdp-user-id')).toBe(person.id)
    expect(requests[0].headers.get('x-cdp-user-name')).toBe(person.name)
    expect(await bodyOf(requests[0])).toStrictEqual({
      requestId: expect.stringMatching(UUID),
      pairs,
      reason: REASON
    })
  })

  it('records the moves on the site whose ORS ID they take or give up, with what the registration service did, and returns that record with its answer', async () => {
    const requests = serveApplies(mswServer)
    const { server, repository } = await createServerWithRecords()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    const { requestId } = await bodyOf(requests[0])
    /** @type {Application} */
    const application = {
      status: 'applied',
      requestId,
      moves,
      appliedBy: person,
      appliedAt: now,
      pairs: registrationServiceResult.pairs
    }
    expect(await repository.list()).toStrictEqual([
      { ...siteKey('004'), application }
    ])
    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      data: [
        {
          type: 'overseasSiteMatchDecisions',
          id: `${ORGANISATION_NUMBER}/${REGISTRATION_NUMBER}/004`,
          links: { self: siteAddress('004') },
          attributes: {
            organisationNumber: ORGANISATION_NUMBER,
            registrationNumber: REGISTRATION_NUMBER,
            orsId: '004',
            application: { ...application, appliedAt: now.toISOString() }
          }
        }
      ],
      meta: {
        requestId,
        released: [],
        warnings: [],
        applications: [{ year: 2027, applicationReference: 'APP-0001' }]
      }
    })
  })

  it('records each site apart, with the pairs that moved its copies, in order of ORS ID', async () => {
    serveApplies(mswServer, () =>
      HttpResponse.json({
        ...registrationServiceResult,
        pairs: [
          ...registrationServiceResult.pairs,
          { from: '003', to: '006', outcome: 'corrected', years: [2027] }
        ]
      })
    )
    const { server, repository } = await createServerWithRecords()

    const response = await server.inject({
      ...postRequest(documentChanging([changeTo006, ...changes])),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(
      jsonApiBodyOf(response).data.map(
        (/** @type {{ id: string }} */ { id }) => id
      )
    ).toStrictEqual([
      `${ORGANISATION_NUMBER}/${REGISTRATION_NUMBER}/004`,
      `${ORGANISATION_NUMBER}/${REGISTRATION_NUMBER}/006`
    ])
    const [site004, site006] = await repository.list()
    expect(site004.application).toMatchObject({
      moves,
      pairs: registrationServiceResult.pairs
    })
    expect(site006.application).toMatchObject({
      moves: [{ copy: changeTo006.copy, from: '003', to: '006' }],
      pairs: [{ from: '003', to: '006', outcome: 'corrected', years: [2027] }]
    })
  })

  it('records every site as pending before it sends the request', async () => {
    const { server, repository } = await createServerWithRecords()
    /** @type {unknown[]} */
    let recordedWhenSent = []
    serveApplies(mswServer, async () => {
      recordedWhenSent = await repository.list()
      return HttpResponse.json(registrationServiceResult)
    })

    await server.inject({
      ...postRequest(documentChanging([changeTo006, ...changes])),
      ...asServiceMaintainerWrite(person)
    })

    expect(recordedWhenSent).toStrictEqual([
      {
        ...siteKey('004'),
        application: expect.objectContaining({ status: 'pending', moves })
      },
      {
        ...siteKey('006'),
        application: expect.objectContaining({ status: 'pending' })
      }
    ])
  })

  it("keeps a person's decision on a site it records", async () => {
    serveApplies(mswServer)
    const { server, repository } = await createServerWithRecords()
    const decision = buildOverseasSiteMatchDecision({
      ...siteKey('004'),
      counterpart: [changes[0].copy]
    })
    await repository.create(decision)

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(await repository.find(decision)).toStrictEqual({
      ...decision,
      application: expect.objectContaining({ status: 'applied' })
    })
    expect(jsonApiBodyOf(response).data[0].attributes).toMatchObject({
      counterpart: decision.counterpart,
      decidedBy: decision.decidedBy
    })
  })

  it('records a person with no name by their email', async () => {
    const requests = serveApplies(mswServer)
    const { server, repository } = await createServerWithRecords()

    await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite({ id: person.id, email: person.email })
    })

    expect(requests[0].headers.get('x-cdp-user-name')).toBe(person.email)
    expect((await repository.find(siteKey('004')))?.application).toMatchObject({
      appliedBy: { id: person.id, email: person.email }
    })
  })

  it('sends a pair once, however many copies hold it, and leaves out a change to the ORS ID a copy already has', async () => {
    const requests = serveApplies(mswServer)
    const { server } = await createServerWithRecords()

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

    expect(await bodyOf(requests[0])).toMatchObject({
      pairs: [{ from: '002', to: '004' }]
    })
  })

  it('refuses changes that leave nothing to change, sending and recording nothing', async () => {
    const requests = serveApplies(mswServer)
    const { server, repository } = await createServerWithRecords()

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
    expect(await repository.list()).toStrictEqual([])
  })

  it('refuses, with an error on each, a change to a copy with no ORS ID, which no pair can name', async () => {
    const requests = serveApplies(mswServer)
    const { server, repository } = await createServerWithRecords()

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
    expect(await repository.list()).toStrictEqual([])
  })

  it('passes on each problem with which the registration service refuses a new request, and records them', async () => {
    const requests = serveApplies(mswServer, refusal)
    const { server, repository } = await createServerWithRecords()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response)).toStrictEqual({ errors: refusedErrors })
    expect(await repository.find(siteKey('004'))).toStrictEqual({
      ...siteKey('004'),
      application: {
        status: 'refused',
        requestId: (await bodyOf(requests[0])).requestId,
        moves,
        appliedBy: person,
        appliedAt: now,
        problems: refusedProblems
      }
    })
  })

  it.for(refusalsOfARealRun)(
    'passes on the refusal of a new request $given, and records it',
    async ({ respond, problem }) => {
      const requests = serveApplies(mswServer, respond)
      const { server, repository } = await createServerWithRecords()

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(jsonApiBodyOf(response)).toStrictEqual({
        errors: [refusedErrorOf(problem)]
      })
      expect(await repository.find(siteKey('004'))).toStrictEqual({
        ...siteKey('004'),
        application: {
          status: 'refused',
          requestId: (await bodyOf(requests[0])).requestId,
          moves,
          appliedBy: person,
          appliedAt: now,
          problems: [problem]
        }
      })
    }
  )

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
    'answers 502 and leaves each site pending when the registration service $given, logging why',
    async ({ respond }) => {
      const requests = serveApplies(mswServer, respond)
      const { server, repository } = await createServerWithRecords()

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
      expect(jsonApiBodyOf(response)).toStrictEqual({
        errors: [unknownOutcome]
      })
      expect(await repository.find(siteKey('004'))).toStrictEqual({
        ...siteKey('004'),
        application: {
          status: 'pending',
          requestId: (await bodyOf(requests[0])).requestId,
          moves,
          appliedBy: person,
          appliedAt: now
        }
      })
      expect(server.loggerMocks.error).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `The registration service failed the ORS ID correction of registration ${REGISTRATION_NUMBER}`
        })
      )
    }
  )

  describe('with the same changes sent earlier and no known outcome', () => {
    it('sends the same request again, for the person who first sent it, and records what became of it', async () => {
      const requests = serveApplies(mswServer)
      const { server, repository } = await createServerWithRecords()
      await storePendingSentEarlier(repository)

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      expect(requests).toHaveLength(1)
      expect(await bodyOf(requests[0])).toStrictEqual({
        requestId: pendingSentEarlier.requestId,
        pairs,
        reason: REASON
      })
      expect(requests[0].headers.get('x-cdp-user-id')).toBe('person-0')
      expect(requests[0].headers.get('x-cdp-user-name')).toBe(
        'earlier@example.com'
      )
      expect(await repository.find(siteKey('004'))).toStrictEqual({
        ...siteKey('004'),
        application: {
          ...pendingSentEarlier,
          status: 'applied',
          pairs: registrationServiceResult.pairs
        }
      })
    })

    it('sends it again for the same changes in another order', async () => {
      const requests = serveApplies(mswServer)
      const { server, repository } = await createServerWithRecords()
      await storePendingSentEarlier(repository)

      await server.inject({
        ...postRequest(documentChanging([changes[1], changes[0]])),
        ...asServiceMaintainerWrite(person)
      })

      expect(await bodyOf(requests[0])).toStrictEqual({
        requestId: pendingSentEarlier.requestId,
        pairs,
        reason: REASON
      })
    })

    it('sends it again while an older request is pending on another site', async () => {
      const requests = serveApplies(mswServer)
      const { server, repository } = await createServerWithRecords()
      const older = {
        ...pendingSentEarlier,
        requestId: '5d9e8f70-1a2b-4c3d-8e4f-5a6b7c8d9e0f',
        moves: [{ copy: changeTo006.copy, from: '003', to: '001' }],
        appliedAt: new Date('2026-12-08T16:00:00.000Z')
      }
      await repository.recordApplication(siteKey('001'), older)
      await storePendingSentEarlier(repository)

      await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(await bodyOf(requests[0])).toStrictEqual({
        requestId: pendingSentEarlier.requestId,
        pairs,
        reason: REASON
      })
      expect(
        (await repository.find(siteKey('001')))?.application
      ).toStrictEqual(older)
    })

    it('passes on a refusal of the request sent again, and keeps it pending, in case the first sending was applied', async () => {
      serveApplies(mswServer, refusal)
      const { server, repository } = await createServerWithRecords()
      await storePendingSentEarlier(repository)

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(jsonApiBodyOf(response)).toStrictEqual({ errors: refusedErrors })
      expect(await repository.find(siteKey('004'))).toStrictEqual({
        ...siteKey('004'),
        application: pendingSentEarlier
      })
    })

    it.for(refusalsOfARealRun)(
      'passes on the refusal of the request sent again $given, and keeps it pending',
      async ({ respond, problem }) => {
        serveApplies(mswServer, respond)
        const { server, repository } = await createServerWithRecords()
        await storePendingSentEarlier(repository)

        const response = await server.inject({
          ...postRequest(documentOf()),
          ...asServiceMaintainerWrite(person)
        })

        expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
        expect(jsonApiBodyOf(response)).toStrictEqual({
          errors: [refusedErrorOf(problem)]
        })
        expect(await repository.find(siteKey('004'))).toStrictEqual({
          ...siteKey('004'),
          application: pendingSentEarlier
        })
      }
    )

    it('answers 502 and keeps it pending when the registration service fails again', async () => {
      serveApplies(mswServer, () => new HttpResponse('Down', { status: 500 }))
      const { server, repository } = await createServerWithRecords()
      await storePendingSentEarlier(repository)

      const response = await server.inject({
        ...postRequest(documentOf()),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
      expect(jsonApiBodyOf(response)).toStrictEqual({
        errors: [unknownOutcome]
      })
      expect(await repository.find(siteKey('004'))).toStrictEqual({
        ...siteKey('004'),
        application: pendingSentEarlier
      })
    })
  })

  it.for([
    {
      given: 'other changes',
      sent: [{ ...changes[0], newOrsId: '005' }, changes[1]]
    },
    { given: 'fewer changes', sent: [changes[0]] },
    { given: 'more changes', sent: [...changes, changeTo006] }
  ])(
    'sends $given than are pending as a new request, for the person applying',
    async ({ sent }) => {
      const requests = serveApplies(mswServer)
      const { server, repository } = await createServerWithRecords()
      await storePendingSentEarlier(repository)

      const response = await server.inject({
        ...postRequest(documentChanging(sent)),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.OK)
      const { requestId } = await bodyOf(requests[0])
      expect(requestId).not.toBe(pendingSentEarlier.requestId)
      expect(requests[0].headers.get('x-cdp-user-id')).toBe(person.id)
    }
  )

  it('sends as a new request the changes left of a pending one, once a later request has changed its other site', async () => {
    const requests = serveApplies(mswServer)
    const { server, repository } = await createServerWithRecords()
    await storePendingSentEarlier(repository)
    await repository.recordApplication(siteKey('006'), {
      ...pendingSentEarlier,
      moves: [{ copy: changeTo006.copy, from: '003', to: '006' }]
    })
    await repository.recordApplication(siteKey('006'), {
      status: 'applied',
      requestId: '5d9e8f70-1a2b-4c3d-8e4f-5a6b7c8d9e0f',
      moves: [{ copy: changeTo006.copy, from: '008', to: '006' }],
      pairs: [{ from: '008', to: '006', outcome: 'corrected', years: [2027] }],
      appliedBy: person,
      appliedAt: now
    })

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    const { requestId } = await bodyOf(requests[0])
    expect(requestId).not.toBe(pendingSentEarlier.requestId)
  })

  it('answers 503 when the connection to the registration service is not configured', async () => {
    const { server, repository } = await createServerWithRecords({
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
    expect(await repository.list()).toStrictEqual([])
  })

  it('refuses a machine, because the registration service records who applied', async () => {
    const { server } = await createServerWithRecords()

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
        title: 'Only a person can record a decision'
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
        const { server } = await createServerWithRecords()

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
      const { server } = await createServerWithRecords()

      const response = await server.inject({
        ...postRequest(documentOf(undefined, { id: 'mine' })),
        ...asServiceMaintainerWrite(person)
      })

      expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
      expect(jsonApiBodyOf(response).errors).toStrictEqual([
        {
          status: '403',
          code: 'client-generated-id',
          title: 'A client cannot give the changes an id',
          source: { pointer: '/data/id' }
        }
      ])
    })

    it('refuses each attribute that says who applied and when', async () => {
      const { server } = await createServerWithRecords()

      const response = await server.inject({
        ...postRequest(
          documentOf({
            organisationNumber: ORGANISATION_NUMBER,
            registrationNumber: REGISTRATION_NUMBER,
            changes,
            appliedBy: person,
            appliedAt: now.toISOString()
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
        { pointer: '/data/attributes/appliedBy' },
        { pointer: '/data/attributes/appliedAt' }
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
        const { server } = await createServerWithRecords()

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
