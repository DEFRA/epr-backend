import { describe, expect, it } from 'vitest'
import { StatusCodes } from 'http-status-codes'

import { asServiceMaintainerRead } from '#test/inject-auth.js'
import {
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from '#test/json-api-route-tests.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import { buildOrsIdCorrection } from '../repository/contract/test-data.js'
import { createServerWithCorrections } from './route-test-helpers.js'

const correction = buildOrsIdCorrection()

const url = `/organisations/${correction.organisationNumber}/registrations/${correction.registrationNumber}/ors-id-correction`

describe('GET /organisations/{organisationNumber}/registrations/{registrationNumber}/ors-id-correction', () => {
  setupAuthContext()

  testWhatReachesTheRoute(
    async () => {
      const { server, repository } = await createServerWithCorrections()
      await repository.create(correction)
      return server
    },
    { method: 'GET', url },
    StatusCodes.OK
  )

  it("reads the registration's correction", async () => {
    const { server, repository } = await createServerWithCorrections()
    await repository.create(correction)

    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      data: {
        type: 'orsIdCorrections',
        id: `${correction.organisationNumber}/${correction.registrationNumber}`,
        links: { self: url },
        attributes: {
          organisationNumber: correction.organisationNumber,
          registrationNumber: correction.registrationNumber,
          changes: correction.changes,
          sites: correction.sites,
          correctedBy: correction.correctedBy,
          correctedAt: correction.correctedAt.toISOString()
        }
      },
      links: { self: url }
    })
  })

  it('answers 404 for a registration not corrected', async () => {
    const { server } = await createServerWithCorrections()

    const response = await server.inject({
      method: 'GET',
      url,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.NOT_FOUND)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      {
        status: '404',
        code: 'no-correction',
        title: "The registration's ORS IDs have not been corrected"
      }
    ])
  })

  it('refuses a path that names no registration', async () => {
    const { server } = await createServerWithCorrections()

    const response = await server.inject({
      method: 'GET',
      url: '/organisations/not-a-number/registrations/R27EX0000000001PL/ors-id-correction',
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.BAD_REQUEST)
    expect(jsonApiBodyOf(response).errors).toStrictEqual([
      expect.objectContaining({
        status: '400',
        code: 'invalid-path',
        title: 'The path does not name a registration'
      })
    ])
  })
})
