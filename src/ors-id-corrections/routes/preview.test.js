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
import { buildPendingCorrection } from '../repository/contract/test-data.js'
import {
  ORGANISATION_NUMBER,
  REGISTRATION_NUMBER,
  correctionDocumentOf,
  createServerWithCorrections,
  problemResponse,
  registrationServiceResult,
  serveOrsIds
} from './route-test-helpers.js'

const key = {
  organisationNumber: toOrganisationNumber(ORGANISATION_NUMBER),
  registrationNumber: toRegistrationNumber(REGISTRATION_NUMBER)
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
      async () => (await createServerWithCorrections()).server,
      previewRequest(document),
      StatusCodes.OK
    )
  })

  it('asks the registration service for a dry run and gives what it would change, by siteId, keeping nothing', async () => {
    const requests = serveOrsIds(mswServer, () =>
      HttpResponse.json({ ...registrationServiceResult, dryRun: true })
    )
    const { server, repository } = await createServerWithCorrections()

    const response = await server.inject({
      ...previewRequest(document),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      data: {
        type: 'orsIdCorrectionPreviews',
        id: `${ORGANISATION_NUMBER}/${REGISTRATION_NUMBER}`,
        attributes: {
          organisationNumber: ORGANISATION_NUMBER,
          registrationNumber: REGISTRATION_NUMBER,
          changed: true,
          sites: [
            {
              siteId: 7,
              previousOrsId: '002',
              orsId: '004',
              outcome: 'corrected'
            },
            {
              siteId: 9,
              previousOrsId: '004',
              orsId: '011',
              outcome: 'generated'
            }
          ]
        }
      }
    })
    expect(new URL(requests[0].url).searchParams.get('dryRun')).toBe('true')
    expect(await repository.find(key)).toBeNull()
  })

  it('previews a registration already corrected, which the registration service says changes nothing', async () => {
    serveOrsIds(mswServer, () =>
      HttpResponse.json({
        ...registrationServiceResult,
        dryRun: true,
        changed: false,
        sites: []
      })
    )
    const { server, repository } = await createServerWithCorrections()
    await repository.create(buildPendingCorrection(key))

    const response = await server.inject({
      ...previewRequest(document),
      ...asServiceMaintainerWrite()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response).data.attributes).toMatchObject({
      changed: false,
      sites: []
    })
  })

  it('passes on the registration service refusing the correction', async () => {
    serveOrsIds(mswServer, () =>
      problemResponse(422, {
        code: 'ors_id_capacity_exceeded',
        title: 'There is no room for new ORS IDs above 999'
      })
    )
    const { server } = await createServerWithCorrections()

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

  it('answers 502 when the registration service fails, with no doubt about whether it changed anything', async () => {
    serveOrsIds(mswServer, () => new HttpResponse('Down', { status: 500 }))
    const { server } = await createServerWithCorrections()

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
    const { server } = await createServerWithCorrections()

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
})
