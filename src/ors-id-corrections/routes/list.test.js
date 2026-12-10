import { describe, expect, it } from 'vitest'
import { StatusCodes } from 'http-status-codes'

import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { asServiceMaintainerRead } from '#test/inject-auth.js'
import {
  jsonApiBodyOf,
  testWhatReachesTheRoute
} from '#test/json-api-route-tests.js'
import { setupAuthContext } from '#vite/helpers/setup-auth-mocking.js'
import {
  buildOrsIdCorrection,
  buildPendingCorrection,
  storeCorrection
} from '../repository/contract/test-data.js'
import { createServerWithCorrections } from './route-test-helpers.js'

const request = { method: 'GET', url: '/ors-id-corrections' }

describe('GET /ors-id-corrections', () => {
  setupAuthContext()

  testWhatReachesTheRoute(
    async () => (await createServerWithCorrections()).server,
    request,
    StatusCodes.OK
  )

  it('lists every correction by registration number', async () => {
    const { server, repository } = await createServerWithCorrections()
    const later = buildOrsIdCorrection({
      registrationNumber: toRegistrationNumber('R27EX0000000002PL')
    })
    const earlier = buildPendingCorrection({
      registrationNumber: toRegistrationNumber('R27EX0000000001PL')
    })
    await storeCorrection(repository, later)
    await storeCorrection(repository, earlier)

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(response.statusCode).toBe(StatusCodes.OK)
    expect(jsonApiBodyOf(response)).toStrictEqual({
      data: [
        { correction: earlier, outcome: {} },
        { correction: later, outcome: { result: later.result } }
      ].map(({ correction, outcome }) => ({
        type: 'orsIdCorrections',
        id: `500001/${correction.registrationNumber}`,
        links: {
          self: `/organisations/500001/registrations/${correction.registrationNumber}/ors-id-correction`
        },
        attributes: {
          organisationNumber: '500001',
          registrationNumber: correction.registrationNumber,
          status: correction.status,
          changes: correction.changes,
          correctedBy: correction.correctedBy,
          correctedAt: '2026-12-10T10:00:00.000Z',
          ...outcome
        }
      })),
      links: { self: '/ors-id-corrections' }
    })
  })

  it('lists none before any registration is corrected', async () => {
    const { server } = await createServerWithCorrections()

    const response = await server.inject({
      ...request,
      ...asServiceMaintainerRead()
    })

    expect(jsonApiBodyOf(response).data).toStrictEqual([])
  })
})
