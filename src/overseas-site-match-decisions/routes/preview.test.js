import { beforeEach, describe, expect, it } from 'vitest'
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
import { buildPendingApplication } from '../repository/contract/test-data.js'
import {
  ORGANISATION_NUMBER,
  REGISTRATION_NUMBER,
  appliedResult,
  askedPairs,
  bodyOf,
  changes,
  correctionDocumentOf,
  createServerWithRecords,
  pairs,
  problemResponse,
  regAccredApi,
  registrationServiceResult,
  serveOrsIds
} from './ors-id-changes-test-helpers.js'

const key = {
  organisationNumber: toOrganisationNumber(ORGANISATION_NUMBER),
  registrationNumber: toRegistrationNumber(REGISTRATION_NUMBER),
  orsId: '004'
}

/** @param {object} payload */
const previewRequest = (payload) => ({
  method: 'POST',
  url: '/ors-id-correction-previews',
  headers: { 'content-type': 'application/vnd.api+json' },
  payload
})

const document = correctionDocumentOf('orsIdCorrectionPreviews')

describe('POST /ors-id-correction-previews', () => {
  const mswServer = setupAuthContext().getServer()

  describe('reached by', () => {
    beforeEach(() => {
      serveOrsIds(mswServer, () =>
        HttpResponse.json({ ...registrationServiceResult, dryRun: true })
      )
    })

    testWhatReachesTheRoute(
      async () => (await createServerWithRecords()).server,
      previewRequest(document),
      StatusCodes.OK
    )
  })

  it('asks the registration service for a dry run of the pairs, once it knows which new ORS ID to pick, and gives what it would do, keeping nothing', async () => {
    const requests = serveOrsIds(mswServer, () =>
      HttpResponse.json({ ...registrationServiceResult, dryRun: true })
    )
    const { server, repository } = await createServerWithRecords()

    const response = await server.inject({
      ...previewRequest(document),
      ...asServiceMaintainerWrite({
        id: 'person-1',
        email: 'admin@example.com',
        name: 'An Admin'
      })
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      data: {
        type: 'orsIdCorrectionPreviews',
        id: `${ORGANISATION_NUMBER}/${REGISTRATION_NUMBER}`,
        attributes: {
          organisationNumber: ORGANISATION_NUMBER,
          registrationNumber: REGISTRATION_NUMBER,
          result: appliedResult
        }
      }
    })
    expect(requests).toHaveLength(2)
    for (const request of requests) {
      expect(new URL(request.url).searchParams.get('dryRun')).toBe('true')
      expect(request.headers.get('x-cdp-user-id')).toBe('person-1')
    }
    expect(await Promise.all(requests.map(bodyOf))).toStrictEqual(
      [askedPairs, pairs].map((sent) => ({
        requestId: expect.any(String),
        pairs: sent,
        reason: 'ORS IDs aligned with the regulator-approved overseas site list'
      }))
    )
    expect(await repository.list()).toStrictEqual([])
  })

  it('previews a registration whose changes are pending, leaving them as they are', async () => {
    serveOrsIds(mswServer, () =>
      HttpResponse.json({ ...registrationServiceResult, dryRun: true })
    )
    const { server, repository } = await createServerWithRecords()
    const pending = await repository.recordApplication(
      key,
      buildPendingApplication()
    )

    const response = await server.inject({
      ...previewRequest(document),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(await repository.find(key)).toStrictEqual(pending)
  })

  it('refuses changes it cannot pair, asking the registration service nothing', async () => {
    const requests = serveOrsIds(mswServer)
    const { server } = await createServerWithRecords()

    const response = await server.inject({
      ...previewRequest(
        correctionDocumentOf('orsIdCorrectionPreviews', {
          organisationNumber: ORGANISATION_NUMBER,
          registrationNumber: REGISTRATION_NUMBER,
          changes: [{ ...changes[0], currentOrsId: null }]
        })
      ),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response).errors[0].code).toBe('copy-has-no-ors-id')
    expect(requests).toHaveLength(0)
  })

  it('answers 503 when the connection to the registration service is not configured', async () => {
    const { server } = await createServerWithRecords({
      config: { regAccredApi: { ...regAccredApi, sharedSecret: '' } }
    })

    const response = await server.inject({
      ...previewRequest(document),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.SERVICE_UNAVAILABLE)
  })

  it('passes on the registration service refusing the correction', async () => {
    serveOrsIds(mswServer, () =>
      problemResponse(422, {
        title: 'There is no room for new ORS IDs above 999',
        errors: [{ code: 'ors_id_capacity_exceeded' }]
      })
    )
    const { server } = await createServerWithRecords()

    const response = await server.inject({
      ...previewRequest(document),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.UNPROCESSABLE_ENTITY)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '422',
        code: 'registration-service-refused',
        title: 'The registration service refused the correction',
        detail:
          'ors_id_capacity_exceeded: There is no room for new ORS IDs above 999'
      }
    ])
  })

  it('shows no brackets on a refusal that names no ORS ID', async () => {
    serveOrsIds(mswServer, () =>
      problemResponse(404, {
        title: 'The ORS IDs could not be corrected',
        errors: [
          {
            code: 'registration_not_found',
            detail: 'No registration has this as its current number.',
            orsIds: []
          }
        ]
      })
    )
    const { server } = await createServerWithRecords()

    const response = await server.inject({
      ...previewRequest(document),
      ...asServiceMaintainerWrite()
    })

    expect(jsonApiBodyOf(response).errors[0].detail).toBe(
      'registration_not_found: No registration has this as its current number.'
    )
  })

  it('answers 502 when the registration service fails, with no doubt about whether it changed anything', async () => {
    serveOrsIds(mswServer, () => new HttpResponse('Down', { status: 500 }))
    const { server } = await createServerWithRecords()

    const response = await server.inject({
      ...previewRequest(document),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_GATEWAY)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      errors: [
        {
          status: '502',
          code: 'registration-service-failed',
          title: 'The registration service did not answer as it should'
        }
      ]
    })
  })

  it('refuses a correction sent as a preview', async () => {
    const { server } = await createServerWithRecords()

    const response = await server.inject({
      ...previewRequest(correctionDocumentOf('orsIdCorrections')),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.CONFLICT)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '409',
        code: 'type-mismatch',
        title: "The resource's type must be orsIdCorrectionPreviews",
        source: { pointer: '/data/type' }
      }
    ])
  })

  it('refuses a document that names no resource type as invalid, not as a mismatch', async () => {
    const { server } = await createServerWithRecords()

    const response = await server.inject({
      ...previewRequest({ data: { attributes: {} } }),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors[0]).toMatchObject({
      code: 'invalid-value'
    })
  })
})
