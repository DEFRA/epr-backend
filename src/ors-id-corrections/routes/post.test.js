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
  appliedSites,
  changes,
  correctionDocumentOf,
  createServerWithCorrections,
  orsIdsBefore,
  problemResponse,
  recordedChanges,
  regAccredApi,
  registrationHolding,
  serveOrsIds,
  serveRegistration
} from './route-test-helpers.js'

const correctionUrl = `/organisations/${ORGANISATION_NUMBER}/registrations/${REGISTRATION_NUMBER}/ors-id-correction`

const key = {
  organisationNumber: toOrganisationNumber(ORGANISATION_NUMBER),
  registrationNumber: toRegistrationNumber(REGISTRATION_NUMBER)
}

const now = new Date('2026-12-10T11:45:00.000Z')

const documentOf = (
  /** @type {Parameters<typeof correctionDocumentOf>[1]} */ attributes = undefined,
  /** @type {object} */ resource = {}
) => correctionDocumentOf('orsIdCorrections', attributes, resource)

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

describe('POST /ors-id-corrections', () => {
  const mswServer = setupAuthContext().getServer()

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
    serveRegistration(mswServer)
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

  it('has the registration service correct the ORS IDs, then records and returns the correction with what became of each site, with where it lives', async () => {
    const requests = serveOrsIds(mswServer)
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    const correction = {
      status: 'corrected',
      ...key,
      changes: recordedChanges,
      sites: appliedSites,
      correctedBy: person,
      correctedAt: now
    }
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
          changes: recordedChanges,
          sites: appliedSites,
          correctedBy: person,
          correctedAt: now.toISOString()
        }
      },
      links: { self: correctionUrl }
    })
    expect(await repository.find(key)).toStrictEqual(correction)
    expect(requests).toHaveLength(1)
    expect(new URL(requests[0].url).searchParams.get('dryRun')).toBe('false')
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

  it('refuses a correction recorded while the registration service was being asked, keeping the first', async () => {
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

  it('refuses with an error on each change the registration service names, and records nothing', async () => {
    serveOrsIds(mswServer, () =>
      problemResponse(409, {
        code: 'duplicate_ors_id',
        title: 'Two sites would share an ORS ID',
        detail: 'Sites 7 and 9 would both be 004',
        siteRefs: ['7', '9']
      })
    )
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    const error = {
      status: '422',
      code: 'registration-service-refused',
      title: 'The registration service refused the correction',
      detail: 'duplicate_ors_id: Sites 7 and 9 would both be 004'
    }
    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      errors: [
        { ...error, source: { pointer: '/data/attributes/changes/0' } },
        { ...error, source: { pointer: '/data/attributes/changes/1' } }
      ]
    })
    expect(await repository.find(key)).toBeNull()
  })

  it('refuses with one error for the whole correction where the registration service names no change, giving its title where it has no detail', async () => {
    serveOrsIds(mswServer, () =>
      problemResponse(404, {
        code: 'registration_not_found',
        title: 'No registration with that number'
      })
    )
    const { server } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      errors: [
        {
          status: '422',
          code: 'registration-service-refused',
          title: 'The registration service refused the correction',
          detail: 'registration_not_found: No registration with that number'
        }
      ]
    })
  })

  it('answers 502 and leaves the correction pending when the registration service fails, logging why', async () => {
    serveOrsIds(mswServer, () => new HttpResponse('Down', { status: 500 }))
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      errors: [
        {
          status: '502',
          code: 'registration-service-failed',
          title: 'The registration service did not answer as it should',
          detail:
            'Whether it corrected the ORS IDs is not known. The correction stays pending until a completion finds out.'
        }
      ]
    })
    expect(await repository.find(key)).toStrictEqual({
      status: 'pending',
      ...key,
      changes: recordedChanges,
      correctedBy: person,
      correctedAt: now
    })
    expect(server.loggerMocks.error).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `The registration service failed the ORS ID correction of registration ${REGISTRATION_NUMBER}`
      })
    )
  })

  it('refuses a change to a copy the registration service does not hold, asking it to change nothing and recording nothing', async () => {
    const requests = serveOrsIds(mswServer)
    serveRegistration(mswServer, () =>
      HttpResponse.json(registrationHolding({ 7: '002' }))
    )
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '422',
        code: 'copy-not-held',
        title: 'The registration service holds no such copy of the site',
        source: { pointer: '/data/attributes/changes/1' }
      }
    ])
    expect(requests).toHaveLength(0)
    expect(await repository.find(key)).toBeNull()
  })

  it('refuses every change where the registration service holds no such registration', async () => {
    const requests = serveOrsIds(mswServer)
    serveRegistration(
      mswServer,
      () => new HttpResponse(null, { status: StatusCodes.NOT_FOUND })
    )
    const { server } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(
      jsonApiBodyOf(response).errors.map(
        (/** @type {{ code: string }} */ { code }) => code
      )
    ).toStrictEqual(['copy-not-held', 'copy-not-held'])
    expect(requests).toHaveLength(0)
  })

  it('answers 502, asking nothing to change and recording nothing, when the registration service cannot be read', async () => {
    const requests = serveOrsIds(mswServer)
    serveRegistration(
      mswServer,
      () => new HttpResponse('Down', { status: 500 })
    )
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...postRequest(documentOf()),
      ...asServiceMaintainerWrite(person)
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '502',
        code: 'registration-service-failed',
        title: 'The registration service did not answer as it should'
      }
    ])
    expect(requests).toHaveLength(0)
    expect(await repository.find(key)).toBeNull()
    expect(server.loggerMocks.error).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `The registration service failed the read of registration ${REGISTRATION_NUMBER}`
      })
    )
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
      {
        given: 'an invalid one',
        document: documentOf({
          organisationNumber: ORGANISATION_NUMBER,
          registrationNumber: REGISTRATION_NUMBER,
          changes: []
        })
      }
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
        changes: [{ copy: changes[0].copy }],
        pointer: '/data/attributes/changes/0/newOrsId'
      },
      {
        given: 'a copy with no siteId',
        changes: [{ copy: { year: 2027 }, newOrsId: '004' }],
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
        changes: [changes[0], { newOrsId: '005' }],
        pointer: '/data/attributes/changes/1/copy'
      }
    ])(
      'refuses $given, pointing at it',
      async ({ changes: given, pointer }) => {
        const { server } = await createServerWithCorrections()

        const response = await server.inject({
          ...postRequest(
            documentOf({
              organisationNumber: ORGANISATION_NUMBER,
              registrationNumber: REGISTRATION_NUMBER,
              changes: given
            })
          ),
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

    it('refuses, with an error on each, copies on different applications that share a siteId, until the registration service can tell them apart', async () => {
      const requests = serveOrsIds(mswServer)
      const registration = registrationHolding(orsIdsBefore)
      serveRegistration(mswServer, () =>
        HttpResponse.json({
          ...registration,
          applications: [
            ...registration.applications,
            {
              ...registration.applications[0],
              applicationReference: 'APP-0002'
            }
          ]
        })
      )
      const { server, repository } = await createServerWithCorrections()
      const onTwoApplications = [
        changes[0],
        {
          copy: { ...changes[0].copy, applicationReference: 'APP-0002' },
          newOrsId: '004'
        }
      ]

      const response = await server.inject({
        ...postRequest(
          documentOf({
            organisationNumber: ORGANISATION_NUMBER,
            registrationNumber: REGISTRATION_NUMBER,
            changes: onTwoApplications
          })
        ),
        ...asServiceMaintainerWrite(person)
      })

      const error = {
        status: '422',
        code: 'indistinct-sites',
        title: 'The registration service cannot yet tell these copies apart'
      }
      expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
      expect(jsonApiBodyOf(response)).toStrictEqual({
        errors: [
          { ...error, source: { pointer: '/data/attributes/changes/0' } },
          { ...error, source: { pointer: '/data/attributes/changes/1' } }
        ]
      })
      expect(requests).toHaveLength(0)
      expect(await repository.find(key)).toBeNull()
    })
  })
})
