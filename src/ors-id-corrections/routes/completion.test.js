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
import {
  buildOrsIdCorrection,
  storeCorrection
} from '../repository/contract/test-data.js'
import {
  ORGANISATION_NUMBER,
  REGISTRATION_NUMBER,
  changes,
  createServerWithCorrections,
  recordedChanges,
  regAccredApi,
  registrationHolding,
  serveOrsIds,
  serveRegistration
} from './route-test-helpers.js'

/** @import { PendingCorrection } from '../repository/port.js' */

const completionsUrl = `/organisations/${ORGANISATION_NUMBER}/registrations/${REGISTRATION_NUMBER}/ors-id-correction/completions`

const key = {
  organisationNumber: toOrganisationNumber(ORGANISATION_NUMBER),
  registrationNumber: toRegistrationNumber(REGISTRATION_NUMBER)
}

const now = new Date('2026-12-10T12:30:00.000Z')

/** @type {PendingCorrection} */
const pending = {
  status: 'pending',
  ...key,
  changes: recordedChanges,
  correctedBy: { id: 'person-1', email: 'admin@example.com', name: 'An Admin' },
  correctedAt: new Date('2026-12-10T11:45:00.000Z')
}

const checker = {
  id: 'person-2',
  email: 'checker@example.com',
  name: 'A Checker'
}

/** The ORS IDs the registration service holds once the changes are in place. */
const orsIdsAfter = { 7: '004', 9: '011' }

/**
 * @param {object} [payload]
 * @param {string} [url]
 */
const completionRequest = (
  payload = { data: { type: 'orsIdCorrectionCompletions' } },
  url = completionsUrl
) => ({
  method: 'POST',
  url,
  headers: { 'content-type': 'application/vnd.api+json' },
  payload
})

/** @param {Record<number, string | null>} orsIds */
const holding = (orsIds) => () => HttpResponse.json(registrationHolding(orsIds))

/** @param {'confirmed' | 'removed'} outcome */
const completionDocument = (outcome) => ({
  data: {
    type: 'orsIdCorrectionCompletions',
    id: `${ORGANISATION_NUMBER}/${REGISTRATION_NUMBER}`,
    attributes: {
      organisationNumber: ORGANISATION_NUMBER,
      registrationNumber: REGISTRATION_NUMBER,
      outcome
    }
  }
})

describe('POST /organisations/{organisationNumber}/registrations/{registrationNumber}/ors-id-correction/completions', () => {
  const mswServer = setupAuthContext().getServer()

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** Has a pending correction stored, and the registration service hold `orsIds`. */
  const withPending = async (
    /** @type {Record<number, string | null>} */ orsIds
  ) => {
    serveRegistration(mswServer, holding(orsIds))
    const { server, repository } = await createServerWithCorrections()
    await storeCorrection(repository, pending)
    return { server, repository }
  }

  describe('reached by', () => {
    testWhatReachesTheRoute(
      async () => (await withPending(orsIdsAfter)).server,
      completionRequest(),
      StatusCodes.OK
    )
  })

  it('confirms the correction where the registration service holds every change, recording what it found and who asked, and changing nothing there', async () => {
    const requests = serveOrsIds(mswServer)
    const { server, repository } = await withPending(orsIdsAfter)

    const response = await server.inject({
      ...completionRequest(),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toStrictEqual(
      completionDocument('confirmed')
    )
    expect(await repository.find(key)).toStrictEqual({
      ...pending,
      status: 'confirmed',
      orsIdsFound: [
        { copy: changes[0].copy, orsId: '004' },
        { copy: changes[1].copy, orsId: '011' }
      ],
      confirmedBy: checker,
      confirmedAt: now
    })
    expect(requests).toHaveLength(0)
  })

  it('removes the correction where the registration service holds none of the changes, so they can be sent again', async () => {
    const { server, repository } = await withPending({ 7: '002', 9: '004' })

    const response = await server.inject({
      ...completionRequest(),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toStrictEqual(completionDocument('removed'))
    expect(await repository.find(key)).toBeNull()
  })

  it.for(
    /** @type {{ given: string, orsIds: Record<number, string | null> }[]} */ ([
      { given: 'some of the changes', orsIds: { 7: '004', 9: '004' } },
      { given: 'a copy with no ORS ID', orsIds: { 7: '004', 9: null } },
      { given: 'too few of the copies', orsIds: { 7: '004' } }
    ])
  )(
    'refuses, leaving the correction pending, where the registration service holds $given',
    async ({ orsIds }) => {
      const { server, repository } = await withPending(orsIds)

      const response = await server.inject({
        ...completionRequest(),
        ...asServiceMaintainerWrite(checker)
      })

      expect(response.statusCode).toBe(StatusCodes.CONFLICT)
      expect(jsonApiBodyOf(response).errors).toStrictEqual([
        {
          status: '409',
          code: 'outcome-unclear',
          title:
            'The registration service holds some of the changes but not all of them',
          detail:
            'The correction stays pending. Compare the registration service with the changes before completing it.'
        }
      ])
      expect(await repository.find(key)).toStrictEqual(pending)
    }
  )

  it('refuses a correction that already has its outcome, without reading the registration service', async () => {
    const reads = serveRegistration(mswServer, holding(orsIdsAfter))
    const { server, repository } = await createServerWithCorrections()
    const corrected = buildOrsIdCorrection(key)
    await storeCorrection(repository, corrected)

    const response = await server.inject({
      ...completionRequest(),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '409',
        code: 'correction-complete',
        title: "The registration's correction already has its outcome",
        detail: `The registration ${REGISTRATION_NUMBER} is not pending`
      }
    ])
    expect(reads.count).toBe(0)
    expect(await repository.find(key)).toStrictEqual(corrected)
  })

  it('refuses, without reading the registration service, while the changes may still be on their way', async () => {
    const reads = serveRegistration(mswServer, holding(orsIdsAfter))
    const { server, repository } = await createServerWithCorrections()
    const justSent = {
      ...pending,
      correctedAt: new Date(now.getTime() - 30_000)
    }
    await storeCorrection(repository, justSent)

    const response = await server.inject({
      ...completionRequest(),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '409',
        code: 'send-in-progress',
        title:
          'The changes may still be on their way to the registration service',
        detail: 'Try again in a minute.'
      }
    ])
    expect(reads.count).toBe(0)
    expect(await repository.find(key)).toStrictEqual(justSent)
  })

  it('answers 404 for a registration with no correction', async () => {
    const { server } = await createServerWithCorrections()

    const response = await server.inject({
      ...completionRequest(),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(jsonApiBodyOf(response).errors[0].code).toBe('no-correction')
  })

  it('answers 502, leaving the correction pending, when the registration service cannot be read', async () => {
    const { server, repository } = await createServerWithCorrections()
    await storeCorrection(repository, pending)
    serveRegistration(
      mswServer,
      () => new HttpResponse('Down', { status: 500 })
    )

    const response = await server.inject({
      ...completionRequest(),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
    expect(jsonApiBodyOf(response).errors[0].code).toBe(
      'registration-service-failed'
    )
    expect(await repository.find(key)).toStrictEqual(pending)
  })

  it('answers 503 when the connection to the registration service is not configured', async () => {
    const { server, repository } = await createServerWithCorrections({
      config: { regAccredApi: { ...regAccredApi, sharedSecret: '' } }
    })
    await storeCorrection(repository, pending)

    const response = await server.inject({
      ...completionRequest(),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.SERVICE_UNAVAILABLE)
    expect(jsonApiBodyOf(response).errors[0].code).toBe(
      'registration-service-not-configured'
    )
  })

  it('refuses a machine, because a completion records who made it', async () => {
    const { server } = await withPending(orsIdsAfter)

    const response = await server.inject({
      ...completionRequest(),
      ...asServiceMaintainerWrite({
        id: 'machine-1',
        name: 'A machine',
        isMachine: true
      })
    })

    expect(response.statusCode).toBe(StatusCodes.FORBIDDEN)
    expect(jsonApiBodyOf(response).errors[0].code).toBe('not-a-person')
  })

  it('refuses a resource of another type', async () => {
    const { server } = await withPending(orsIdsAfter)

    const response = await server.inject({
      ...completionRequest({ data: { type: 'orsIdCorrections' } }),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '409',
        code: 'type-mismatch',
        title: "The resource's type must be orsIdCorrectionCompletions",
        source: { pointer: '/data/type' }
      }
    ])
  })

  it('refuses a document with no resource', async () => {
    const { server } = await withPending(orsIdsAfter)

    const response = await server.inject({
      ...completionRequest({}),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
  })

  it('refuses a path that names no registration', async () => {
    const { server } = await withPending(orsIdsAfter)

    const response = await server.inject({
      ...completionRequest(
        undefined,
        `/organisations/not-a-number/registrations/${REGISTRATION_NUMBER}/ors-id-correction/completions`
      ),
      ...asServiceMaintainerWrite(checker)
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors[0].code).toBe('invalid-path')
  })
})
