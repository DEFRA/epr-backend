import { delay, http, HttpResponse } from 'msw'

import { expectedSignature } from '#common/helpers/reg-accred-api-test-helpers.js'
import { toRegistrationNumber } from '#domain/organisations/numbers.js'
import { setupMsw } from '#vite/setup-msw.js'

import {
  IndistinctSites,
  RegistrationServiceRefusal,
  setRegistrationServiceOrsIds
} from './registration-service-ors-ids.js'

/** @import { RegAccredApiConfig } from '#common/helpers/reg-accred-api.js' */
/** @import { OrsIdCorrectionRequest } from './registration-service-ors-ids.js' */

/** @type {RegAccredApiConfig} */
const config = {
  baseUrl: 'https://registration-service.test',
  clientId: 'epr-ReEx-Client',
  sharedSecret: 'secret',
  accreditationsPageSize: 100
}

const REGISTRATION_NUMBER = toRegistrationNumber('R27EX5001180042PL')

const ORS_IDS_URL = `${config.baseUrl}/admin/registrations/:registrationNumber/overseas-sites/ors-ids`

/** @type {OrsIdCorrectionRequest} */
const correction = {
  registrationNumber: REGISTRATION_NUMBER,
  changes: [
    {
      copy: { year: 2027, applicationReference: 'APP-0001', siteId: 7 },
      newOrsId: '004'
    },
    { copy: { year: 2027, siteId: 9 }, newOrsId: null }
  ],
  correctedBy: { id: 'user-1', email: 'admin@example.com', name: 'An Admin' }
}

/** A result as RA-867's draft says the registration service serves it. */
const result = {
  dryRun: false,
  changed: true,
  registrationNumber: REGISTRATION_NUMBER,
  sites: [
    {
      siteRef: '7',
      siteName: 'Alpha Reprocessor',
      country: 'France',
      previousOrsId: '002',
      orsId: '004',
      outcome: 'corrected'
    },
    { siteRef: '9', previousOrsId: '004', orsId: '011', outcome: 'generated' }
  ],
  applications: [{ applicationReference: 'APP-0001', year: 2027 }]
}

const expectedOutcome = {
  changed: true,
  sites: [
    {
      siteId: 7,
      previousOrsId: '002',
      orsId: '004',
      outcome: 'corrected'
    },
    { siteId: 9, previousOrsId: '004', orsId: '011', outcome: 'generated' }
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

describe('setRegistrationServiceOrsIds', () => {
  describe("against RA-867's draft contract, which names each site by its siteId until the registration service settles what a siteRef is", () => {
    it("sends a PUT to the registration's ORS IDs, with each site's new ORS ID and the person who corrects them", async () => {
      const requests = serveOrsIds(() => HttpResponse.json(result))

      await setRegistrationServiceOrsIds(config, correction, { dryRun: false })

      expect(requests).toHaveLength(1)
      const [request] = requests
      expect(new URL(request.url).pathname).toBe(
        `/admin/registrations/${REGISTRATION_NUMBER}/overseas-sites/ors-ids`
      )
      expect(await request.json()).toStrictEqual({
        sites: [
          { siteRef: '7', orsId: '004' },
          { siteRef: '9', orsId: null }
        ],
        changedBy: { userId: 'user-1', displayName: 'An Admin' },
        reason: 'Regulator-approved ORS ID alignment'
      })
    })

    it('refuses, without sending anything, copies on different applications that share a siteId, which the draft cannot tell apart', async () => {
      const requests = serveOrsIds(() => HttpResponse.json(result))

      const failure = await setRegistrationServiceOrsIds(
        config,
        {
          ...correction,
          changes: [
            ...correction.changes,
            {
              copy: { year: 2028, applicationReference: 'APP-0002', siteId: 7 },
              newOrsId: '004'
            }
          ]
        },
        { dryRun: false }
      ).catch((/** @type {unknown} */ error) => error)

      expect(failure).toStrictEqual(new IndistinctSites([7]))
      expect(requests).toHaveLength(0)
    })

    it('gives the person by their email where they have no name', async () => {
      const requests = serveOrsIds(() => HttpResponse.json(result))

      await setRegistrationServiceOrsIds(
        config,
        {
          ...correction,
          correctedBy: { id: 'user-1', email: 'admin@example.com' }
        },
        { dryRun: false }
      )

      expect(await requests[0].json()).toMatchObject({
        changedBy: { userId: 'user-1', displayName: 'admin@example.com' }
      })
    })

    it.for([
      { dryRun: true, query: 'true' },
      { dryRun: false, query: 'false' }
    ])('asks for a dry run with dryRun=$query', async ({ dryRun, query }) => {
      const requests = serveOrsIds(() =>
        HttpResponse.json({ ...result, dryRun })
      )

      await setRegistrationServiceOrsIds(config, correction, { dryRun })

      expect(new URL(requests[0].url).searchParams.get('dryRun')).toBe(query)
    })

    it('gives what changed, by siteId, as the registration service says', async () => {
      serveOrsIds(() => HttpResponse.json(result))

      expect(
        await setRegistrationServiceOrsIds(config, correction, {
          dryRun: false
        })
      ).toStrictEqual(expectedOutcome)
    })

    it('gives a site that had no ORS ID a previous ORS ID of null', async () => {
      serveOrsIds(() =>
        HttpResponse.json({
          ...result,
          sites: [{ ...result.sites[1], previousOrsId: null }]
        })
      )

      const outcome = await setRegistrationServiceOrsIds(config, correction, {
        dryRun: false
      })

      expect(outcome.sites).toStrictEqual([
        { ...expectedOutcome.sites[1], previousOrsId: null }
      ])
    })

    it('refuses a result in a shape the draft does not give', async () => {
      serveOrsIds(() => HttpResponse.json({ ...result, sites: 'none' }))

      await expect(
        setRegistrationServiceOrsIds(config, correction, { dryRun: false })
      ).rejects.toThrow(
        `The registration service answered the ORS ID correction of registration ${REGISTRATION_NUMBER} in a shape it does not publish`
      )
    })

    it.for([400, 404, 409, 422])(
      'turns a %i problem into a refusal that keeps its code, title, detail and the sites it is about',
      async (status) => {
        serveOrsIds(() =>
          problemResponse(status, {
            code: 'duplicate_ors_id',
            title: 'Two sites would share an ORS ID',
            detail: 'Sites 7 and 9 would both be 004',
            siteRefs: ['7', '9']
          })
        )

        const refusal = await setRegistrationServiceOrsIds(config, correction, {
          dryRun: false
        }).catch((/** @type {unknown} */ error) => error)

        expect(refusal).toBeInstanceOf(RegistrationServiceRefusal)
        expect(refusal).toMatchObject({
          status,
          code: 'duplicate_ors_id',
          title: 'Two sites would share an ORS ID',
          detail: 'Sites 7 and 9 would both be 004',
          siteIds: [7, 9]
        })
      }
    )

    it('turns a problem with no detail or sites into a refusal with neither', async () => {
      serveOrsIds(() =>
        problemResponse(404, {
          code: 'registration_not_found',
          title: 'No registration with that number'
        })
      )

      const refusal = await setRegistrationServiceOrsIds(config, correction, {
        dryRun: false
      }).catch((/** @type {unknown} */ error) => error)

      expect(refusal).toStrictEqual(
        new RegistrationServiceRefusal({
          status: 404,
          code: 'registration_not_found',
          title: 'No registration with that number'
        })
      )
      expect(refusal).not.toHaveProperty('detail')
      expect(refusal).not.toHaveProperty('siteIds')
    })
  })

  it('signs the request as the registration service checks it', async () => {
    const requests = serveOrsIds(() => HttpResponse.json(result))

    await setRegistrationServiceOrsIds(config, correction, { dryRun: false })

    const { headers } = requests[0]
    expect(headers.get('x-cdp-client-id')).toBe(config.clientId)
    expect(headers.get('x-cdp-auth-signature')).toBe(
      expectedSignature(headers, config.sharedSecret)
    )
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('accept')).toBe('application/json')
  })

  it.for([400, 403, 500, 503])(
    'fails without a refusal on a %i that carries no problem',
    async (status) => {
      serveOrsIds(() => new HttpResponse('Something went wrong', { status }))

      const failure = await setRegistrationServiceOrsIds(config, correction, {
        dryRun: false
      }).catch((/** @type {unknown} */ error) => error)

      expect(failure).not.toBeInstanceOf(RegistrationServiceRefusal)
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

    const failure = await setRegistrationServiceOrsIds(config, correction, {
      dryRun: false
    }).catch((/** @type {unknown} */ error) => error)

    expect(failure).toStrictEqual(
      new Error(
        `The registration service answered the ORS ID correction of registration ${REGISTRATION_NUMBER} with 409`
      )
    )
  })

  it.for([401, 403, 500])(
    'fails without a refusal on a %i, which is not the request at fault',
    async (status) => {
      serveOrsIds(() =>
        problemResponse(status, { code: 'forbidden', title: 'Forbidden' })
      )

      const failure = await setRegistrationServiceOrsIds(config, correction, {
        dryRun: false
      }).catch((/** @type {unknown} */ error) => error)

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
      setRegistrationServiceOrsIds(config, correction, {
        dryRun: false,
        timeoutMs: 10
      })
    ).rejects.toThrow()
  })
})
