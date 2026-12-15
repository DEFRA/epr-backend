import { delay, http, HttpResponse } from 'msw'

import { expectedSignature } from '#common/helpers/reg-accred-api-test-helpers.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { setupMsw } from '#vite/setup-msw.js'

import {
  RegistrationServiceRefusal,
  setRegistrationServiceOrsIds
} from './registration-service-ors-ids.js'

/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OrsIdCorrectionCall } from './registration-service-ors-ids.js' */

/** @type {RegAccredApiConfig} */
const config = {
  baseUrl: 'https://registration-service.test',
  clientId: 'epr-ReEx-Client',
  sharedSecret: 'secret',
  accreditationsPageSize: 100
}

const REGISTRATION_NUMBER = toRegistrationNumber('R27EX5001180042PL')

const ORS_IDS_URL = `${config.baseUrl}/admin/registrations/:registrationNumber/overseas-sites/ors-ids`

/** @type {OrsIdCorrectionCall} */
const call = {
  registrationNumber: REGISTRATION_NUMBER,
  request: {
    requestId: '6f1c2b9e-3d4a-4e5f-8a7b-9c0d1e2f3a4b',
    pairs: [
      { from: '002', to: '004' },
      { from: '004', to: null }
    ],
    reason: 'ORS IDs aligned with the regulator-approved overseas site list'
  },
  appliedBy: { id: 'user-1', email: 'admin@example.com', name: 'An Admin' }
}

/** A result as RA-867 says the registration service serves it. */
const result = {
  requestId: call.request.requestId,
  dryRun: false,
  changed: true,
  registrationNumber: REGISTRATION_NUMBER,
  pairs: [
    {
      from: '002',
      to: '004',
      outcome: 'corrected',
      siteName: 'Alpha Reprocessor',
      country: 'France',
      years: [2027]
    },
    { from: '004', to: '011', outcome: 'generated', years: [2026, 2027] }
  ],
  released: ['009'],
  warnings: [
    { code: 'duplicate_ors_id', detail: 'Two sites hold 007', orsIds: ['007'] }
  ],
  applications: [
    {
      applicationReference: 'AP27EA500500ABPL',
      accreditationNumber: 'A27EX5001180042PL',
      year: 2027
    },
    { applicationReference: null, accreditationNumber: null, year: 2027 }
  ]
}

const expectedResult = {
  pairs: [
    { from: '002', to: '004', outcome: 'corrected', years: [2027] },
    { from: '004', to: '011', outcome: 'generated', years: [2026, 2027] }
  ],
  released: ['009'],
  warnings: [
    { code: 'duplicate_ors_id', detail: 'Two sites hold 007', orsIds: ['007'] }
  ],
  applications: [
    {
      year: 2027,
      applicationReference: 'AP27EA500500ABPL',
      accreditationNumber: 'A27EX5001180042PL'
    },
    { year: 2027 }
  ]
}

/**
 * @param {number} status
 * @param {object} problem
 */
const problemResponse = (status, problem) =>
  HttpResponse.json(problem, {
    status,
    headers: { 'content-type': 'application/problem+json' }
  })

const mswServer = setupMsw()

/**
 * Answers every call with `respond`, and collects each request it receives.
 *
 * @param {() => Response | Promise<Response>} respond
 */
const serveOrsIds = (respond) => {
  /** @type {Request[]} */
  const requests = []
  mswServer.use(
    http.put(ORS_IDS_URL, ({ request }) => {
      requests.push(request.clone())
      return respond()
    })
  )
  return requests
}

/** @param {Promise<unknown>} sent */
const failureOf = (sent) => sent.catch((/** @type {unknown} */ error) => error)

describe('setRegistrationServiceOrsIds', () => {
  it("sends a PUT to the registration's ORS IDs, with the request as its body", async () => {
    const requests = serveOrsIds(() => HttpResponse.json(result))

    await setRegistrationServiceOrsIds(config, call, { dryRun: false })

    expect(requests).toHaveLength(1)
    const [request] = requests
    expect(new URL(request.url).pathname).toBe(
      `/admin/registrations/${REGISTRATION_NUMBER}/overseas-sites/ors-ids`
    )
    expect(await request.json()).toStrictEqual(call.request)
  })

  it('names the person it acts for in the user headers', async () => {
    const requests = serveOrsIds(() => HttpResponse.json(result))

    await setRegistrationServiceOrsIds(config, call, { dryRun: false })

    expect(requests[0].headers.get('x-cdp-user-id')).toBe('user-1')
    expect(requests[0].headers.get('x-cdp-user-name')).toBe('An Admin')
  })

  it('names the person by their email where they have no name, and signs for it', async () => {
    const requests = serveOrsIds(() => HttpResponse.json(result))

    await setRegistrationServiceOrsIds(
      config,
      { ...call, appliedBy: { id: 'user-1', email: 'admin@example.com' } },
      { dryRun: false }
    )

    const { headers } = requests[0]
    expect(headers.get('x-cdp-user-name')).toBe('admin@example.com')
    expect(headers.get('x-cdp-auth-signature')).toBe(
      expectedSignature(headers, config.sharedSecret)
    )
  })

  it('signs the request for the person, as the registration service checks it', async () => {
    const requests = serveOrsIds(() => HttpResponse.json(result))

    await setRegistrationServiceOrsIds(config, call, { dryRun: false })

    const { headers } = requests[0]
    expect(headers.get('x-cdp-client-id')).toBe(config.clientId)
    expect(headers.get('x-cdp-auth-signature')).toBe(
      expectedSignature(headers, config.sharedSecret)
    )
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('accept')).toBe('application/json')
  })

  it.for([
    { dryRun: true, query: 'true' },
    { dryRun: false, query: 'false' }
  ])('asks for a dry run with dryRun=$query', async ({ dryRun, query }) => {
    const requests = serveOrsIds(() => HttpResponse.json({ ...result, dryRun }))

    await setRegistrationServiceOrsIds(config, call, { dryRun })

    expect(new URL(requests[0].url).searchParams.get('dryRun')).toBe(query)
  })

  it('gives what the registration service says it did, leaving out what it does not have', async () => {
    serveOrsIds(() => HttpResponse.json(result))

    expect(
      await setRegistrationServiceOrsIds(config, call, { dryRun: false })
    ).toStrictEqual(expectedResult)
  })

  it('gives a warning with no detail or ORS IDs with neither', async () => {
    serveOrsIds(() =>
      HttpResponse.json({ ...result, warnings: [{ code: 'no_ors_id' }] })
    )

    const { warnings } = await setRegistrationServiceOrsIds(config, call, {
      dryRun: false
    })

    expect(warnings).toStrictEqual([{ code: 'no_ors_id' }])
  })

  it('refuses a result in a shape RA-867 does not give', async () => {
    serveOrsIds(() => HttpResponse.json({ ...result, pairs: 'none' }))

    await expect(
      setRegistrationServiceOrsIds(config, call, { dryRun: false })
    ).rejects.toThrow(
      `The registration service answered the ORS ID correction of registration ${REGISTRATION_NUMBER} in a shape it does not publish`
    )
  })

  it.for([400, 404, 409, 422])(
    'turns a %i problem into a refusal that keeps its title and every error',
    async (status) => {
      serveOrsIds(() =>
        problemResponse(status, {
          title: 'The ORS IDs cannot be changed',
          status,
          errors: [
            {
              code: 'duplicate_ors_id',
              detail: 'Two sites would hold 004',
              orsIds: ['002', '004']
            },
            { code: 'stale_ors_id' }
          ]
        })
      )

      const refusal = await failureOf(
        setRegistrationServiceOrsIds(config, call, { dryRun: false })
      )

      expect(refusal).toStrictEqual(
        new RegistrationServiceRefusal({
          status,
          title: 'The ORS IDs cannot be changed',
          problems: [
            {
              code: 'duplicate_ors_id',
              detail: 'Two sites would hold 004',
              orsIds: ['002', '004']
            },
            { code: 'stale_ors_id' }
          ]
        })
      )
    }
  )

  it("turns a 409 that names only the domain model's broken rule into a refusal for that rule", async () => {
    serveOrsIds(() =>
      problemResponse(409, {
        title: 'The change breaks a rule of the domain model.',
        status: 409,
        rule: 'YearAlreadyAccredited'
      })
    )

    const refusal = await failureOf(
      setRegistrationServiceOrsIds(config, call, { dryRun: false })
    )

    expect(refusal).toStrictEqual(
      new RegistrationServiceRefusal({
        status: 409,
        title: 'The change breaks a rule of the domain model.',
        problems: [
          {
            code: 'YearAlreadyAccredited',
            detail: 'The change breaks a rule of the domain model.'
          }
        ]
      })
    )
  })

  it('turns a 503 that says corrections are unavailable into a refusal', async () => {
    const problem = {
      code: 'alignment_unavailable',
      detail:
        'ORS IDs can only be corrected while legacy and the domain model are written together.'
    }
    serveOrsIds(() =>
      problemResponse(503, {
        title: 'The ORS IDs could not be corrected',
        status: 503,
        errors: [problem]
      })
    )

    const refusal = await failureOf(
      setRegistrationServiceOrsIds(config, call, { dryRun: false })
    )

    expect(refusal).toStrictEqual(
      new RegistrationServiceRefusal({
        status: 503,
        title: 'The ORS IDs could not be corrected',
        problems: [problem]
      })
    )
  })

  it('fails without a refusal on a concurrent change, which is to be sent again', async () => {
    serveOrsIds(() =>
      problemResponse(409, {
        title: 'The registration changed',
        errors: [{ code: 'concurrent_change' }]
      })
    )

    const failure = await failureOf(
      setRegistrationServiceOrsIds(config, call, { dryRun: false })
    )

    expect(failure).not.toBeInstanceOf(RegistrationServiceRefusal)
    expect(failure).toStrictEqual(
      new Error(
        `The registration service answered the ORS ID correction of registration ${REGISTRATION_NUMBER} with 409`
      )
    )
  })

  it.for([400, 403, 500, 502, 503])(
    'fails without a refusal on a %i that carries no problem',
    async (status) => {
      serveOrsIds(() => new HttpResponse('Something went wrong', { status }))

      const failure = await failureOf(
        setRegistrationServiceOrsIds(config, call, { dryRun: false })
      )

      expect(failure).toStrictEqual(
        new Error(
          `The registration service answered the ORS ID correction of registration ${REGISTRATION_NUMBER} with ${status}`
        )
      )
    }
  )

  it('fails without a refusal on a 409 whose JSON is not a problem', async () => {
    serveOrsIds(() =>
      HttpResponse.json({ message: 'Conflict' }, { status: 409 })
    )

    const failure = await failureOf(
      setRegistrationServiceOrsIds(config, call, { dryRun: false })
    )

    expect(failure).toStrictEqual(
      new Error(
        `The registration service answered the ORS ID correction of registration ${REGISTRATION_NUMBER} with 409`
      )
    )
  })

  it.for([401, 403, 500, 502, 503])(
    'fails without a refusal on a %i, which is not the request at fault',
    async (status) => {
      serveOrsIds(() =>
        problemResponse(status, {
          title: 'Case Management could not be updated',
          errors: [{ code: 'case_management_update_failed' }]
        })
      )

      const failure = await failureOf(
        setRegistrationServiceOrsIds(config, call, { dryRun: false })
      )

      expect(failure).not.toBeInstanceOf(RegistrationServiceRefusal)
      expect(failure).toBeInstanceOf(Error)
    }
  )

  it('gives up on a registration service that does not answer in time', async () => {
    serveOrsIds(async () => {
      await delay('infinite')
      return HttpResponse.json(result)
    })

    await expect(
      setRegistrationServiceOrsIds(config, call, {
        dryRun: false,
        timeoutMs: 10
      })
    ).rejects.toThrow()
  })
})
